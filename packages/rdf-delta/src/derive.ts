/**
 * Running the plan: CONSTRUCT the templates, then work out what actually
 * changes.
 *
 * The raw template instantiations overstate the change, because SPARQL Update
 * is defined on a graph store and not on a list of instructions: deleting a
 * triple that is absent and inserting one that is already present are both
 * no-ops, and a triple both deleted and re-inserted by the same operation never
 * goes away. With `S` the store, `D*` and `I*` the instantiated templates, the
 * post-state is `S' = (S \ D*) ∪ I*`, so what an observer sees change is
 *
 *     deletions = (S ∩ D*) \ I*
 *     additions = I* \ S
 *
 * Both raw counts are kept alongside, because "you asked to delete 12, 9 of
 * them existed" is the interesting half of a preview.
 *
 * The same arithmetic composes a *program*, because it is stated over sets and
 * not over one operation: an operation that removes what an earlier one added
 * cancels it, and the accumulator below does exactly that. What it cannot do on
 * its own is let operation N *see* what N−1 wrote. A store in the same process
 * lets it: `inPlace.ts` applies the operations and takes them back.
 */

import { UnsupportedUpdateError } from './errors.js';
import {
  QuadSet,
  graphIri,
  quadHasBlankNode,
  quadKey,
  termToNTriples,
  withGraph,
  type QuadLike,
  type TermLike,
} from './terms.js';
import { planUpdate, type GraphOperationPlan, type OperationPlan, type QuadOperationPlan, type TemplatePart } from './plan.js';
import { graphOperationEffect, type GraphOperationRecord, type GraphOpOptions } from './graphOps.js';
import { templateOperations } from './compiledUpdate.js';
import { replay, templateStep, type InPlaceStore, type ReplayStep } from './inPlace.js';
import { oxigraphDatasetOptions } from './oxigraph.js';
import type { DeltaDataset, DeltaStore } from './deltaStore.js';

export type { DeltaStore } from './deltaStore.js';

/** The ground effect of one update, computed without running it. */
export interface Patch {
  additions: QuadLike[];
  deletions: QuadLike[];
  additionCount: number;
  deletionCount: number;
  /** Template instantiations before the net-effect trim, for preview copy. */
  rawInsertCount: number;
  rawDeleteCount: number;
  containsBlankNodes: boolean;
  /**
   * False when a blank-node-bearing deletion candidate could not be tested for
   * membership (a store with no `inPlace`), or when a graph-management operation
   * was counted rather than enumerated — in both cases the quad sets are not
   * the whole truth about what an observer would see change.
   */
  netEffectExact: boolean;
  /**
   * `ground-sparql` — applicable as `DELETE DATA … ; INSERT DATA …` anywhere.
   * `store` — carries blank nodes, so it must be applied through a store API.
   * `graph-ops` — carries a graph-management operation the quad sets do not
   * express, so it is a preview and an audit record but not a diff to apply.
   */
  applyMode: 'ground-sparql' | 'store' | 'graph-ops';
  /** Whether the inverse patch is expressible, i.e. no blank nodes to re-mint. */
  revertible: boolean;
  /** Graph-management operations the update performs. Usually empty. */
  graphOps: GraphOperationRecord[];
}

export interface DeriveOptions {
  /**
   * Turn graph-management operations into the quads they move, by reading the
   * graphs they name. Off by default: `DROP GRAPH <g>` should not silently
   * become a full scan of `g`.
   */
  enumerateGraphOps?: boolean;
  /** Refuse rather than enumerate more than this many triples per operation. */
  enumerationCap?: number;
  /**
   * The dataset the update's `WHERE` clauses read (`using-graph-uri`). The
   * reads derived from a `WHERE` clause take it as a read dataset. The checks
   * of what the store holds run without it, because a write acts on the store.
   * The update text must not name its own graphs (`USING`, `WITH`).
   */
  dataset?: DeltaDataset;
}

const EXISTENCE_CHUNK = 500;

/** Enough to enumerate an ordinary working graph, small enough to notice. */
const DEFAULT_ENUMERATION_CAP = 100_000;

/** Derive the patch one update would produce, without executing it. */
export async function derivePatch(
  updateString: string,
  store: DeltaStore,
  options: DeriveOptions = {},
): Promise<Patch> {
  const graphOptions = {
    enumerate: options.enumerateGraphOps === true,
    cap: options.enumerationCap ?? DEFAULT_ENUMERATION_CAP,
  };
  const dataset = options.dataset && (options.dataset.defaultGraphs !== undefined || options.dataset.namedGraphs !== undefined)
    ? options.dataset
    : undefined;

  if (store.inPlace) return deriveOnStore(updateString, store.inPlace, graphOptions, dataset);

  const { operations } = planUpdate(updateString);
  refuseInteraction(operations);
  return run(operations, store, graphOptions, dataset);
}

/**
 * Derive on a store in the same process.
 *
 * Nothing here may be asynchronous: between two operations the store holds the
 * state in the middle of the program, and other callers must not read it.
 */
function deriveOnStore(
  updateString: string,
  store: InPlaceStore<QuadLike>,
  graphOptions: GraphOpOptions,
  dataset: DeltaDataset | undefined,
): Patch {
  const operations = templateOperations(updateString);
  const graphOps: GraphOperationRecord[] = [];
  const readOptions = oxigraphDatasetOptions(dataset);
  let rawInsertCount = 0;
  let rawDeleteCount = 0;

  const effectOf = (plan: GraphOperationPlan, options: GraphOpOptions) => {
    const reads = graphOperationEffect(plan, options);
    let next = reads.next();
    while (!next.done) {
      next = reads.next(
        'select' in next.value
          ? (store.query(next.value.select) as Map<string, TermLike>[]).map((row) => Object.fromEntries(row))
          : (store.query(next.value.construct) as QuadLike[]),
      );
    }
    return next.value;
  };

  const steps = operations.map((operation, index) => (): ReplayStep<QuadLike> => {
    if (!('kind' in operation)) {
      const step = templateStep(store, operation, undefined, readOptions);
      rawDeleteCount += step.deletes.size;
      rawInsertCount += step.inserts.size;
      return step;
    }
    let effect = effectOf(operation, graphOptions);
    graphOps.push(effect.record);
    rawDeleteCount += effect.rawDeletes.length;
    rawInsertCount += effect.rawInserts.length;
    const unrecorded = !effect.record.enumerated;
    const reader = operations.slice(index + 1).some((later) => 'kind' in later || later.select !== null);
    if (unrecorded && reader) {
      // Later operations read the result, so the quads are needed although the
      // patch gives only their number.
      if (operation.form === 'load') {
        throw new UnsupportedUpdateError(
          `Operation ${index + 1} of ${operations.length} is LOAD, and a later operation reads the store. The document is outside the store, so the result cannot be derived.`,
        );
      }
      effect = effectOf(operation, { enumerate: true, cap: Infinity });
    }
    const keyed = (quads: QuadLike[]) => new Map(quads.map((quad) => [quadKey(quad), quad]));
    return { deletes: keyed(effect.rawDeletes), inserts: keyed(effect.rawInserts), unrecorded };
  });

  const { deletions, additions } = replay(store, steps);
  return toPatch({ deletions, additions, rawDeleteCount, rawInsertCount, netEffectExact: true, graphOps });
}

/**
 * Refuse a program in which an operation reads the store after another one
 * wrote to it.
 *
 * A single operation reads the store once, and a program of ground operations
 * (`INSERT DATA` / `DELETE DATA`) composes by set arithmetic alone. For any
 * other program, each operation has to be derived on the state that the earlier
 * ones left, and a store that only answers SPARQL cannot be put in that state
 * for a preview.
 */
function refuseInteraction(operations: readonly OperationPlan[]): void {
  if (operations.length < 2) return;
  const index = operations.findIndex((operation) => !operation.ground);
  if (index === -1) return;
  throw new UnsupportedUpdateError(
    `Operation ${index + 1} of ${operations.length} reads the store (${operations[index]!.form}), ` +
      'and would have to be previewed against the state the earlier operations leave behind. ' +
      'This backend is not in the same process, so multi-operation programs are supported here only when ' +
      'every operation is ground.',
  );
}

async function run(
  operations: readonly OperationPlan[],
  store: DeltaStore,
  graphOptions: GraphOpOptions,
  dataset: DeltaDataset | undefined,
): Promise<Patch> {
  const additions = new QuadSet();
  const deletions = new QuadSet();
  const graphOps: GraphOperationRecord[] = [];
  let rawInsertCount = 0;
  let rawDeleteCount = 0;
  let netEffectExact = true;

  for (const operation of operations) {
    let rawDeletes: QuadLike[];
    let rawInserts: QuadLike[];
    // An enumerated graph operation read its deletions out of the store a
    // moment ago, so asking the store again whether it holds them is a second
    // full pass for an answer already known.
    let deletesKnownPresent = false;

    if (operation.kind === 'graph') {
      const reads = graphOperationEffect(operation, graphOptions);
      let next = reads.next();
      while (!next.done) {
        next = reads.next('select' in next.value ? await store.select(next.value.select) : await store.construct(next.value.construct));
      }
      const effect = next.value;
      graphOps.push(effect.record);
      rawDeletes = effect.rawDeletes;
      rawInserts = effect.rawInserts;
      deletesKnownPresent = effect.record.enumerated;
    } else {
      rawDeletes = await instantiate(operation, operation.deleteParts, store, dataset);
      rawInserts = await instantiate(operation, operation.insertParts, store, dataset);
    }

    rawDeleteCount += rawDeletes.length;
    rawInsertCount += rawInserts.length;

    const inserted = new QuadSet(rawInserts);
    const present = deletesKnownPresent
      ? { set: new QuadSet(rawDeletes), exact: true }
      : await existing(store, rawDeletes);
    netEffectExact &&= present.exact;

    // Order matters: a triple this operation deletes and re-inserts survives,
    // so the deletions are trimmed against this operation's own insertions.
    for (const quad of rawDeletes) {
      if (inserted.has(quad)) continue;
      if (additions.has(quad)) {
        // Added by an earlier operation in the same program, now removed:
        // nothing an observer of the whole program ever sees.
        additions.delete(quad);
        continue;
      }
      if (present.set.has(quad)) deletions.add(quad);
    }

    const absent = await missing(store, rawInserts);
    for (const quad of rawInserts) {
      if (deletions.has(quad)) {
        // Deleted by an earlier operation and put back: also a no-op overall.
        deletions.delete(quad);
        continue;
      }
      if (absent.has(quad)) additions.add(quad);
    }
  }

  return toPatch({
    deletions: deletions.values(),
    additions: additions.values(),
    rawDeleteCount,
    rawInsertCount,
    netEffectExact,
    graphOps,
  });
}

type PatchParts = Pick<Patch, 'deletions' | 'additions' | 'rawDeleteCount' | 'rawInsertCount' | 'netEffectExact' | 'graphOps'>;

function toPatch({ deletions, additions, rawDeleteCount, rawInsertCount, netEffectExact, graphOps }: PatchParts): Patch {
  const containsBlankNodes = [...additions, ...deletions].some(quadHasBlankNode);
  const unexpressed = graphOps.some((record) => !record.enumerated);

  return {
    additions,
    deletions,
    additionCount: additions.length,
    deletionCount: deletions.length,
    rawInsertCount,
    rawDeleteCount,
    containsBlankNodes,
    netEffectExact: netEffectExact && !unexpressed,
    applyMode: unexpressed ? 'graph-ops' : containsBlankNodes ? 'store' : 'ground-sparql',
    // An unexpressed graph operation has no inverse in the quad sets either:
    // re-inserting what a counted DROP removed is not something this patch can
    // describe, because it never recorded what was removed.
    revertible: !containsBlankNodes && !unexpressed,
    graphOps,
  };
}

/** Instantiate one template: one CONSTRUCT per graph-homogeneous part. */
async function instantiate(
  operation: QuadOperationPlan,
  parts: readonly TemplatePart[],
  store: DeltaStore,
  dataset: DeltaDataset | undefined,
): Promise<QuadLike[]> {
  const quads: QuadLike[] = [];
  const readOptions = dataset ? { dataset } : undefined;

  for (const part of parts) {
    if (part.graph.kind === 'variable') {
      // `GRAPH ?g { … }` in a template: CONSTRUCT cannot project the graph, so
      // the variable's values are read first and each one gets its own
      // CONSTRUCT with the variable pinned. Exact, at one extra query per
      // distinct graph.
      const variable = part.graph.value;
      const rows = await store.select(
        `${operation.prologue}\nSELECT DISTINCT ?${variable}${operation.datasetText}\nWHERE ${operation.whereText}`,
        readOptions,
      );
      for (const row of rows) {
        const value = row[variable];
        if (!value || value.termType !== 'NamedNode') continue;
        const pinned = `{ VALUES ?${variable} { <${value.value}> } ${operation.whereText} }`;
        const constructed = await store.construct(constructQuery(operation, part.text, pinned), readOptions);
        for (const quad of constructed) quads.push(withGraph(quad, value.value));
      }
      continue;
    }

    const constructed = await store.construct(constructQuery(operation, part.text, operation.whereText), readOptions);
    const graph = part.graph.kind === 'iri' ? part.graph.value : undefined;
    for (const quad of constructed) quads.push(withGraph(quad, graph));
  }

  return quads;
}

function constructQuery(operation: QuadOperationPlan, template: string, whereText: string): string {
  return `${operation.prologue}\nCONSTRUCT {\n${template}\n}${operation.datasetText}\nWHERE ${whereText}`;
}

/** Which of `candidates` the store already holds. */
async function existing(
  store: DeltaStore,
  candidates: readonly QuadLike[],
): Promise<{ set: QuadSet; exact: boolean }> {
  const set = new QuadSet();
  if (candidates.length === 0) return { set, exact: true };

  let exact = true;
  const groundable: QuadLike[] = [];
  for (const quad of candidates) {
    if (quadHasBlankNode(quad)) {
      // No way to name it in SPARQL text. It was almost certainly matched out
      // of the store a moment ago, so keeping it reaches the right end state —
      // but "almost certainly" is what `netEffectExact: false` is recording.
      set.add(quad);
      exact = false;
    } else {
      groundable.push(quad);
    }
  }

  for (const quad of await lookup(store, groundable)) set.add(quad);
  return { set, exact };
}

/** Which of `candidates` the store does not hold. */
async function missing(store: DeltaStore, candidates: readonly QuadLike[]): Promise<QuadSet> {
  const absent = new QuadSet();
  if (candidates.length === 0) return absent;

  const groundable: QuadLike[] = [];
  for (const quad of candidates) {
    // A blank node minted by the template is new by construction, so the
    // membership test is answerable without asking.
    if (quadHasBlankNode(quad)) absent.add(quad);
    else groundable.push(quad);
  }

  const present = new QuadSet(await lookup(store, groundable));
  for (const quad of groundable) {
    if (!present.has(quad)) absent.add(quad);
  }
  return absent;
}

/**
 * Ask the store which of these ground quads it holds, in batches.
 *
 * One query per graph per chunk, rather than one per quad: a `VALUES` block
 * joined against the pattern is the portable way to ask a membership question
 * of an endpoint that only speaks SPARQL.
 */
async function lookup(store: DeltaStore, quads: readonly QuadLike[]): Promise<QuadLike[]> {
  const found: QuadLike[] = [];
  const byGraph = new Map<string | undefined, QuadLike[]>();
  for (const quad of quads) {
    const graph = graphIri(quad);
    const bucket = byGraph.get(graph);
    if (bucket) bucket.push(quad);
    else byGraph.set(graph, [quad]);
  }

  for (const [graph, bucket] of byGraph) {
    for (let offset = 0; offset < bucket.length; offset += EXISTENCE_CHUNK) {
      const chunk = bucket.slice(offset, offset + EXISTENCE_CHUNK);
      const values = chunk
        .map(
          (quad) =>
            `(${termToNTriples(quad.subject)} ${termToNTriples(quad.predicate)} ${termToNTriples(quad.object)})`,
        )
        .join('\n');
      const pattern = graph === undefined ? '?s ?p ?o .' : `GRAPH <${graph}> { ?s ?p ?o . }`;
      const rows = await store.select(
        `SELECT ?s ?p ?o WHERE {\nVALUES (?s ?p ?o) {\n${values}\n}\n${pattern}\n}`,
      );
      for (const row of rows) {
        if (!row.s || !row.p || !row.o) continue;
        found.push({
          subject: row.s,
          predicate: row.p,
          object: row.o,
          graph: graph === undefined ? null : { termType: 'NamedNode', value: graph },
        });
      }
    }
  }

  return found;
}
