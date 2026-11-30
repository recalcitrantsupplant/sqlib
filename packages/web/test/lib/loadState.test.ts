/**
 * The load state every screen reads before it shows empty, missing or zero.
 */
import { describe, it, expect } from 'vitest';
import { combineStatus, isPending, isSettled, lookup, statusOf, whenReady } from '@/lib/loadState';

describe('loadState', () => {
  it('counts idle and loading as pending, ready and error as settled', () => {
    expect(isPending('idle')).toBe(true);
    expect(isPending('loading')).toBe(true);
    expect(isSettled('ready')).toBe(true);
    expect(isSettled('error')).toBe(true);
  });

  it('reads a store that has not started its first load as idle, not ready', () => {
    expect(statusOf({ loading: false, loaded: false, error: null })).toBe('idle');
    expect(statusOf({ loading: true, loaded: false })).toBe('loading');
    expect(statusOf({ loading: false, loaded: false, error: 'boom' })).toBe('error');
    // A reload keeps the rows on screen: the list stays ready while it runs.
    expect(statusOf({ loading: true, loaded: true })).toBe('ready');
  });

  it('is ready only when every source is ready', () => {
    expect(combineStatus('ready', 'ready')).toBe('ready');
    expect(combineStatus('ready', 'loading')).toBe('loading');
    expect(combineStatus('ready', 'idle')).toBe('idle');
    expect(combineStatus('loading', 'error')).toBe('error');
  });

  it('hides the value until it is ready', () => {
    expect(whenReady('loading', [])).toBeUndefined();
    expect(whenReady('ready', [])).toEqual([]);
  });

  it('calls an item missing only once its source is ready', () => {
    expect(lookup('loading', null)).toEqual({ state: 'pending' });
    expect(lookup('idle', undefined)).toEqual({ state: 'pending' });
    expect(lookup('ready', null)).toEqual({ state: 'missing' });
    expect(lookup('loading', 'q')).toEqual({ state: 'found', value: 'q' });
  });
});
