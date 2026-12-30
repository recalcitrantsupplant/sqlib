/**
 * Reaching a backend as a {@link DeltaStore}.
 *
 * `packages/rdf-delta` asks for two read-only entry points and, optionally, the
 * store itself. In-process Oxigraph gives all of them, and the package ships
 * that adapter. This module is the other case: a backend that is reachable only
 * over SPARQL, where both entry points are built out of an `ISparqlExecutor`.
 */

import * as oxigraph from 'oxigraph';
import type { DeltaReadOptions, DeltaStore, QuadLike, TermLike } from '@sparql-query-lib/rdf-delta';
import { oxigraphDeltaStore } from '@sparql-query-lib/rdf-delta';
import type { ISparqlExecutor } from '../server/ISparqlExecutor.js';
import type { SparqlResultsJson } from './query-chaining.js';

export { oxigraphDeltaStore };

const N_QUADS = 'application/n-quads';

/**
 * A SPARQL term as it arrives in results JSON, including the `triple` form
 * SPARQL 1.2 uses for an RDF 1.2 triple term.
 */
type ResultTerm =
  | { type: 'uri' | 'bnode'; value: string }
  | { type: 'literal'; value: string; datatype?: string; 'xml:lang'?: string }
  | { type: 'triple'; value: { subject: ResultTerm; predicate: ResultTerm; object: ResultTerm } };

/**
 * A {@link DeltaStore} over anything that speaks SPARQL.
 *
 * No `inPlace`: the store is in another process. SPARQL text cannot name a
 * blank node, so a deletion that carries one cannot be checked, and the patch
 * reports `netEffectExact: false`. A program whose operations read one another
 * is refused by name, because its operations cannot be applied for a preview
 * without other clients seeing them.
 */
export function executorDeltaStore(executor: ISparqlExecutor): DeltaStore {
  return {
    async construct(sparql: string, options?: DeltaReadOptions): Promise<QuadLike[]> {
      const { result } = await executor.constructQueryParsed(sparql, { acceptHeader: N_QUADS, dataset: options?.dataset });
      return parseNQuads(typeof result === 'string' ? result : '');
    },

    async select(sparql: string, options?: DeltaReadOptions): Promise<Array<Record<string, TermLike>>> {
      const { result } = await executor.selectQueryParsed(sparql, {
        acceptHeader: 'application/sparql-results+json',
        dataset: options?.dataset,
      });
      if (typeof result === 'string') {
        throw new Error('Backend returned SELECT results as text where JSON was requested');
      }
      const bindings = (result as SparqlResultsJson).results?.bindings ?? [];
      return bindings.map((binding) => {
        const row: Record<string, TermLike> = {};
        for (const [variable, value] of Object.entries(binding)) {
          row[variable] = fromResultTerm(value as ResultTerm);
        }
        return row;
      });
    },
  };
}

/**
 * Parse an N-Quads document into quads.
 *
 * Through Oxigraph rather than a hand-rolled reader: the same parser the rest of
 * the stack reads RDF with, so a literal escape or a triple term that round-trips
 * everywhere else round-trips here too.
 */
function parseNQuads(document: string): QuadLike[] {
  if (!document.trim()) return [];
  const store = new oxigraph.Store();
  store.load(document, { format: N_QUADS });
  return store.match(null, null, null, null) as unknown as QuadLike[];
}

function fromResultTerm(term: ResultTerm): TermLike {
  switch (term.type) {
    case 'uri':
      return { termType: 'NamedNode', value: term.value };
    case 'bnode':
      return { termType: 'BlankNode', value: term.value };
    case 'triple':
      return {
        termType: 'Quad',
        subject: fromResultTerm(term.value.subject),
        predicate: fromResultTerm(term.value.predicate),
        object: fromResultTerm(term.value.object),
      };
    case 'literal':
    default: {
      const literal = term as Extract<ResultTerm, { type: 'literal' }>;
      return {
        termType: 'Literal',
        value: literal.value,
        language: literal['xml:lang'],
        datatype: literal.datatype ? { value: literal.datatype } : undefined,
      };
    }
  }
}
