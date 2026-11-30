/**
 * Where a piece of server data is in its life: not asked for yet, on its way,
 * here, or failed.
 *
 * A list is `[]` and a lookup is `null` both before the first answer and
 * after an answer that holds nothing. A screen that reads only the value
 * shows "No queries yet." or "MISSING" while the data is still on its way.
 * A screen decides on empty, missing or zero only when the status is `ready`.
 *
 * `idle` counts as not settled. A store that has not started its first load
 * holds nothing it can vouch for.
 */
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/** True when the data has answered: with rows, with none, or with an error. */
export function isSettled(status: LoadStatus): boolean {
  return status === 'ready' || status === 'error';
}

/** True until the data has answered. Show placeholders, never an empty state. */
export function isPending(status: LoadStatus): boolean {
  return !isSettled(status);
}

/**
 * The status of a screen that needs several sources. It is ready only when
 * all of them are. An error in one is an error for the screen.
 */
export function combineStatus(...statuses: LoadStatus[]): LoadStatus {
  if (statuses.includes('error')) return 'error';
  if (statuses.every((status) => status === 'ready')) return 'ready';
  if (statuses.includes('loading')) return 'loading';
  return 'idle';
}

/** The status a store with `loading`, `loaded` and `error` flags is in. */
export function statusOf(flags: { loading: boolean; loaded: boolean; error?: string | null }): LoadStatus {
  if (flags.loaded) return 'ready';
  if (flags.loading) return 'loading';
  if (flags.error) return 'error';
  return 'idle';
}

/**
 * The value, or `undefined` until the status is `ready`. Read this where a
 * screen decides on empty or zero. TypeScript then refuses `.length === 0`
 * until the code has handled the unsettled case.
 */
export function whenReady<T>(status: LoadStatus, value: T): T | undefined {
  return status === 'ready' ? value : undefined;
}

/**
 * The result of finding one item by id in data that may still be loading.
 * `missing` only once the source is ready and the id is not in it.
 */
export type Lookup<T> =
  | { state: 'found'; value: T }
  | { state: 'missing' }
  | { state: 'pending' };

export function lookup<T>(status: LoadStatus, value: T | null | undefined): Lookup<T> {
  if (value !== null && value !== undefined) return { state: 'found', value };
  return status === 'ready' ? { state: 'missing' } : { state: 'pending' };
}
