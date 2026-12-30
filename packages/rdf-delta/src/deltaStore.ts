/**
 * What this package needs of a store.
 *
 * Two read-only SPARQL entry points are enough for one operation, because a
 * derivation is a read. Any store that answers a query can give a preview.
 *
 * A store in the same process also offers `inPlace`, which gives two more
 * things:
 *
 * - **Exact membership.** SPARQL text cannot name a blank node, so a store that
 *   answers only SPARQL cannot say whether it holds a quad that has one. Such a
 *   deletion is kept, and the patch reports `netEffectExact: false`.
 * - **Programs whose operations read one another.** Operation N has to be
 *   derived on the state that N−1 left. The operations are applied to the store
 *   and taken back. Without `inPlace`, such a program is refused by name.
 */

import type { InPlaceStore } from './inPlace.js';
import type { QuadLike, TermLike } from './terms.js';

/**
 * A run-time dataset: the graphs `FROM` / `FROM NAMED` (on a read) or
 * `USING` / `USING NAMED` (on an update) would name. An absent part of a
 * dataset that gives the other part has no graphs (SPARQL 1.1 Query §13.2).
 */
export interface DeltaDataset {
  defaultGraphs?: string[];
  namedGraphs?: string[];
}

/** Options of a derived read. */
export interface DeltaReadOptions {
  /** The update's dataset, applied to a read derived from its `WHERE` clause. */
  dataset?: DeltaDataset;
}

export interface DeltaStore {
  construct(sparql: string, options?: DeltaReadOptions): Promise<QuadLike[]>;
  select(sparql: string, options?: DeltaReadOptions): Promise<Array<Record<string, TermLike>>>;
  /** The store itself, when it is in the same process and one caller at a time writes to it. */
  inPlace?: InPlaceStore<QuadLike>;
}
