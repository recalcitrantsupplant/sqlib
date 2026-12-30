/**
 * An Oxigraph-backed {@link DeltaStore}.
 *
 * In-process Oxigraph is the reference target. The derivation is synchronous
 * there, it can ask about a blank node, and it can derive a program whose
 * operations read one another.
 *
 * Oxigraph is not imported here. The store is taken structurally, which keeps
 * this package free of the ~1 MiB WebAssembly build and lets a caller pass the
 * store it already has: the API's `OxigraphStoreManager`, a browser store, or a
 * throwaway one in a test.
 */

import type { DeltaDataset, DeltaReadOptions, DeltaStore } from './deltaStore.js';
import type { InPlaceStore } from './inPlace.js';
import type { QuadLike, TermLike } from './terms.js';

/**
 * The subset of Oxigraph's `Store` this adapter uses. `QuadLike` is wider than
 * the quads that Oxigraph's own types name, so the quads are untyped here.
 */
export interface OxigraphStoreLike {
  query(query: string, options?: Record<string, unknown>): unknown;
  update(update: string): void;
  has(quad: never): boolean;
  add(quad: never): void;
  delete(quad: never): void;
}

/**
 * A dataset as Oxigraph's `default_graph` and `named_graphs` options. An
 * absent part is an empty list when the other part is given (SPARQL 1.1
 * Query §13.2). Oxigraph takes any RDF/JS named node, so plain objects do.
 */
export function oxigraphDatasetOptions(dataset: DeltaDataset | undefined): Record<string, unknown> {
  if (!dataset || (dataset.defaultGraphs === undefined && dataset.namedGraphs === undefined)) return {};
  const named = (value: string) => ({ termType: 'NamedNode', value });
  return {
    default_graph: (dataset.defaultGraphs ?? []).map(named),
    named_graphs: (dataset.namedGraphs ?? []).map(named),
  };
}

/** Wrap an Oxigraph store as a {@link DeltaStore}. */
export function oxigraphDeltaStore(store: OxigraphStoreLike): DeltaStore {
  return {
    inPlace: store as unknown as InPlaceStore<QuadLike>,

    async construct(sparql: string, options?: DeltaReadOptions): Promise<QuadLike[]> {
      return store.query(sparql, oxigraphDatasetOptions(options?.dataset)) as QuadLike[];
    },

    async select(sparql: string, options?: DeltaReadOptions): Promise<Array<Record<string, TermLike>>> {
      const rows = store.query(sparql, oxigraphDatasetOptions(options?.dataset)) as Array<Map<string, TermLike>>;
      return rows.map((row) => Object.fromEntries(row));
    },
  };
}
