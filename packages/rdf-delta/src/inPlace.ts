/**
 * Derive the net change of a compiled update on a store in the same process.
 *
 * An operation can read what an earlier one wrote. This module therefore applies
 * each operation to the store before it derives the next one, and takes all of
 * them back at the end. A copy of the store would cost time in proportion to the
 * store, and would give its blank nodes new labels.
 *
 * The derivation is synchronous, so no other code in the process can read the
 * store between the first write and the last. It imports no SPARQL parser:
 * `compiledUpdate.ts` runs one when the application is built.
 */

import { applyTemplateArguments, assignArgumentSets, type QueryTemplate, type TemplateArgumentSet } from '@sparql-query-lib/runtime';
import { graphIri, quadKey, type NamedNodeLike, type QuadLike, type TermLike } from './terms.js';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const RDF_LANG_STRING = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString';

/** A term of a DELETE or INSERT template, in JSON. */
export type TemplateTerm =
  | { variable: string }
  | { iri: string }
  | { blank: string }
  | { literal: string; language?: string; datatype?: string }
  /** An RDF 1.2 triple term. */
  | { triple: [subject: TemplateTerm, predicate: TemplateTerm, object: TemplateTerm] };

export interface TemplateQuad {
  subject: TemplateTerm;
  predicate: TemplateTerm;
  object: TemplateTerm;
  /** Null for the default graph. */
  graph: TemplateTerm | null;
}

/** One operation of an update. `S` is the type of its SELECT: a template, or text with its arguments applied. */
interface Operation<S> {
  /** The WHERE clause as `SELECT *`. Null for `INSERT DATA` and `DELETE DATA`, whose templates have no variables. */
  select: S | null;
  delete: TemplateQuad[];
  insert: TemplateQuad[];
}

export type CompiledOperation = Operation<QueryTemplate>;
export type BoundOperation = Operation<string>;

/** The parts of an RDF/JS data factory that a template needs. The `oxigraph` module is one. */
export interface TermFactory<Q> {
  namedNode(value: string): TermLike;
  blankNode(value: string): TermLike;
  /** The second argument is a language tag, or the datatype as a term. */
  literal(value: string, languageOrDatatype: string | TermLike): TermLike;
  defaultGraph(): TermLike;
  quad(subject: TermLike, predicate: TermLike, object: TermLike, graph: TermLike): Q;
}

/** Plain RDF/JS objects, with no `equals`. Oxigraph accepts them as arguments. */
const plainTerms: TermFactory<QuadLike> = {
  namedNode: (value) => ({ termType: 'NamedNode', value }),
  blankNode: (value) => ({ termType: 'BlankNode', value }),
  literal: (value, kind) =>
    typeof kind === 'string'
      ? { termType: 'Literal', value, language: kind, datatype: plainTerms.namedNode(RDF_LANG_STRING) as NamedNodeLike }
      : { termType: 'Literal', value, language: '', datatype: kind as NamedNodeLike },
  defaultGraph: () => ({ termType: 'DefaultGraph', value: '' }),
  quad: (subject, predicate, object, graph) =>
    ({ termType: 'Quad', value: '', subject, predicate, object, graph }) as QuadLike,
};

/** A store in the same process. The Oxigraph `Store` fits. */
export interface InPlaceStore<Q> {
  /** The rows of a SELECT as maps from a variable name to a term, or the answer of an ASK. */
  query(sparql: string, options?: Record<string, unknown>): unknown;
  update(sparql: string): void;
  has(quad: Q): boolean;
  add(quad: Q): void;
  delete(quad: Q): void;
}

export interface NetChange<Q> {
  deletions: Q[];
  additions: Q[];
}

/**
 * Apply argument sets to the SELECT of each operation.
 *
 * The slots of all operations take their sets in order, as one update text
 * does (`assignArgumentSets`). Omitting a set would run its operation on every
 * match, so each slot needs one.
 */
export function bindOperations(
  operations: readonly CompiledOperation[],
  argumentSets: readonly TemplateArgumentSet[] = [],
): BoundOperation[] {
  const slotVars = operations.flatMap((operation) => operation.select?.slots.map((slot) => slot.vars) ?? []);
  const { slots, unmatched } = assignArgumentSets(slotVars, argumentSets);
  const missing = slotVars.filter((_, index) => slots[index] === undefined);
  if (missing.length > 0 || unmatched.length > 0) {
    const list = (sets: readonly (readonly string[])[]) => sets.map((vars) => `[${vars.join(', ')}]`).join(', ') || 'none';
    throw new Error(`The arguments do not fit the update. Slots with no argument: ${list(missing)}. Arguments with no slot: ${list(unmatched.map((set) => set.head.vars))}.`);
  }
  let next = 0;
  return operations.map(({ select, ...templates }) => {
    if (!select) return { ...templates, select: null };
    const own = slots.slice(next, (next += select.slots.length)) as TemplateArgumentSet[];
    return { ...templates, select: applyTemplateArguments(select, own) };
  });
}

/**
 * The quads that the update would remove and add. The store is unchanged when
 * this returns or throws.
 *
 * A template quad with an unbound variable, or with a term that its position
 * does not allow, is left out (SPARQL 1.1 Update §3.1.3). A blank node of a
 * template is new for each row.
 *
 * `terms` makes the quads of the result. Give it the `oxigraph` module to get
 * Oxigraph's own objects. The default makes plain objects, which take less time.
 */
export function deriveInPlace(store: InPlaceStore<QuadLike>, operations: readonly BoundOperation[]): NetChange<QuadLike>;
export function deriveInPlace<Q>(store: InPlaceStore<Q>, operations: readonly BoundOperation[], terms: TermFactory<Q>): NetChange<Q>;
export function deriveInPlace(
  store: InPlaceStore<QuadLike>,
  operations: readonly BoundOperation[],
  terms: TermFactory<QuadLike> = plainTerms,
): NetChange<QuadLike> {
  return replay(store, operations.map((operation) => () => templateStep(store, operation, terms)));
}

/** What one operation asks for, before the store is consulted. */
export interface ReplayStep<Q> {
  deletes: Map<string, Q>;
  inserts: Map<string, Q>;
  /** Later operations see the step, and the net change leaves it out. */
  unrecorded?: boolean;
}

/** Fill both templates of an operation from one run of its SELECT. */
export function templateStep<Q = QuadLike>(
  store: InPlaceStore<Q>,
  operation: BoundOperation,
  terms: TermFactory<Q> = plainTerms as unknown as TermFactory<Q>,
  queryOptions?: Record<string, unknown>,
): ReplayStep<Q> {
  const rows = operation.select === null
    ? [new Map<string, TermLike>()]
    : (store.query(operation.select, queryOptions) as Map<string, TermLike>[]);
  const step: ReplayStep<Q> = { deletes: new Map(), inserts: new Map() };
  for (const row of rows) {
    for (const quad of instantiate(operation.delete, row, terms)) step.deletes.set(keyOf(quad), quad);
    for (const quad of instantiate(operation.insert, row, terms)) step.inserts.set(keyOf(quad), quad);
  }
  return step;
}

/** Derive each step on the state that the earlier ones left, and restore the store. */
export function replay<Q>(store: InPlaceStore<Q>, steps: ReadonlyArray<() => ReplayStep<Q>>): NetChange<Q> {
  const net = new Map<string, { quad: Q; added: boolean }>();
  const applied: NetChange<Q>[] = [];
  const createdGraphs = new Set<string>();
  const apply = ({ deletions, additions }: NetChange<Q>) => {
    for (const quad of deletions) store.delete(quad);
    for (const quad of additions) store.add(quad);
  };

  try {
    steps.forEach((derive, index) => {
      const { deletes, inserts, unrecorded } = derive();
      // `deletions = (S ∩ D*) \ I*` and `additions = I* \ S`, as in `derive.ts`.
      const removed = [...deletes].filter(([key, quad]) => !inserts.has(key) && store.has(quad));
      const inserted = [...inserts].filter(([, quad]) => !store.has(quad));
      if (!unrecorded) {
        for (const [key, quad] of removed) {
          if (net.get(key)?.added) net.delete(key);
          else net.set(key, { quad, added: false });
        }
        for (const [key, quad] of inserted) {
          if (net.get(key)?.added === false) net.delete(key);
          else net.set(key, { quad, added: true });
        }
      }
      // The last operation has no reader, so it is not applied.
      if (index === steps.length - 1) return;
      // Oxigraph keeps a graph after its last quad goes, so note the new ones.
      for (const graph of new Set(inserted.map(([, quad]) => graphIri(quad as QuadLike)))) {
        if (graph !== undefined && store.query(`ASK { GRAPH <${graph}> {} }`) === false) createdGraphs.add(graph);
      }
      const step = { deletions: removed.map(([, quad]) => quad), additions: inserted.map(([, quad]) => quad) };
      applied.push(step);
      apply(step);
    });
  } finally {
    for (const { deletions, additions } of applied.reverse()) apply({ deletions: additions, additions: deletions });
    for (const graph of createdGraphs) store.update(`DROP SILENT GRAPH <${graph}>`);
  }

  const change: NetChange<Q> = { deletions: [], additions: [] };
  for (const { quad, added } of net.values()) (added ? change.additions : change.deletions).push(quad);
  return change;
}

const isNode = (term: TermLike): boolean => term.termType === 'NamedNode' || term.termType === 'BlankNode';

const keyOf = (quad: unknown): string => quadKey(quad as QuadLike);

let minted = 0;

function* instantiate<Q>(template: readonly TemplateQuad[], row: Map<string, TermLike>, terms: TermFactory<Q>): Generator<Q> {
  const blanks = new Map<string, TermLike>();
  const bind = (term: TemplateTerm): TermLike | undefined => {
    if ('variable' in term) return row.get(term.variable);
    if ('iri' in term) return terms.namedNode(term.iri);
    if ('blank' in term) {
      let node = blanks.get(term.blank);
      if (!node) blanks.set(term.blank, (node = terms.blankNode(`n${Date.now().toString(36)}${(minted++).toString(36)}`)));
      return node;
    }
    if ('triple' in term) {
      const [subject, predicate, object] = term.triple.map(bind);
      if (!subject || !predicate || !object || !isNode(subject) || predicate.termType !== 'NamedNode') return undefined;
      return terms.quad(subject, predicate, object, terms.defaultGraph()) as TermLike;
    }
    return terms.literal(term.literal, term.language ?? terms.namedNode(term.datatype ?? XSD_STRING));
  };
  for (const quad of template) {
    const subject = bind(quad.subject);
    const predicate = bind(quad.predicate);
    const object = bind(quad.object);
    const graph = quad.graph === null ? terms.defaultGraph() : bind(quad.graph);
    if (!subject || !predicate || !object || !graph) continue;
    if (!isNode(subject) || predicate.termType !== 'NamedNode' || !(isNode(graph) || graph.termType === 'DefaultGraph')) continue;
    yield terms.quad(subject, predicate, object, graph);
  }
}
