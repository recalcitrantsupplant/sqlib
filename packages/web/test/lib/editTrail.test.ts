/**
 * The edit count along the path of states (`lib/editTrail.ts`).
 *
 * The count is the number of edits on the path from the saved version to the
 * current state, with every loop removed: an edit back to an earlier state
 * counts as that state's edit. The property tests check this against a model
 * that keeps the whole path of states, with no fingerprints and no limit.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  EDIT_TRAIL_LIMIT,
  bodyFingerprint,
  nextEditTrail,
  readTrail,
  type EditTrailState,
} from '@/lib/editTrail';

/** Apply a sequence of autosaved bodies to a draft, from no draft. */
function run(bodies: unknown[], start: EditTrailState | null = null): EditTrailState {
  let state: EditTrailState | null = start;
  for (const body of bodies) state = nextEditTrail(state, bodyFingerprint(body));
  if (!state) throw new Error('no autosave ran');
  return state;
}

/** The model: the loop-erased path of bodies. Its length is the count. */
function modelCount(bodies: string[]): number {
  const path: string[] = [];
  for (const body of bodies) {
    const at = path.indexOf(body);
    if (at >= 0) path.length = at + 1;
    else path.push(body);
  }
  return path.length;
}

describe('nextEditTrail', () => {
  it('counts the first autosave of a draft as 1 edit', () => {
    expect(run(['a'])).toEqual({ edits: 1, trail: [bodyFingerprint('a')] });
  });

  it('counts each new state as one more edit', () => {
    expect(run(['a', 'b', 'c']).edits).toBe(3);
  });

  it('leaves the count where it was after a space is typed and deleted', () => {
    expect(run(['SELECT 1', 'SELECT 1 ', 'SELECT 1']).edits).toBe(1);
    expect(run(['a', 'b', 'b ', 'b']).edits).toBe(2);
  });

  it('counts a partial revert as the edit it goes back to, and goes on from there', () => {
    const back = run(['a', 'b', 'c', 'd', 'b']);
    expect(back.edits).toBe(2);
    expect(back.trail).toEqual([bodyFingerprint('a'), bodyFingerprint('b')]);
    expect(run(['e'], back).edits).toBe(3);
  });

  it('counts a redo back to a later state as a new edit, because the undo dropped it', () => {
    // Undo to b drops c; redo to c is one edit past b again.
    expect(run(['a', 'b', 'c', 'b', 'c']).edits).toBe(3);
  });

  it('leaves the count as it is when the same body is autosaved twice', () => {
    expect(run(['a', 'b', 'b', 'b']).edits).toBe(2);
  });

  it('keeps the count of a draft written before the trail existed, and starts the trail there', () => {
    const legacy: EditTrailState = { edits: 7 };
    const one = nextEditTrail(legacy, bodyFingerprint('x'));
    expect(one).toEqual({ edits: 8, trail: [bodyFingerprint('x')] });
    const two = nextEditTrail(one, bodyFingerprint('y'));
    expect(two.edits).toBe(9);
    // Back to x is edit 8; the 7 earlier edits are not on the trail and stay counted.
    expect(nextEditTrail(two, bodyFingerprint('x')).edits).toBe(8);
  });

  it('reads a draft with 0 edits, or a broken count, as a new draft', () => {
    expect(nextEditTrail({ edits: 0 }, bodyFingerprint('a')).edits).toBe(1);
    expect(nextEditTrail({ edits: -3 }, bodyFingerprint('a')).edits).toBe(1);
    expect(nextEditTrail({ edits: Number.NaN }, bodyFingerprint('a')).edits).toBe(1);
    expect(nextEditTrail({ edits: 2.5 }, bodyFingerprint('a')).edits).toBe(1);
  });

  it('uses only the last entries of a trail that is longer than the count', () => {
    const state: EditTrailState = { edits: 2, trail: ['p', 'q', bodyFingerprint('a'), bodyFingerprint('b')] };
    expect(nextEditTrail(state, bodyFingerprint('a'))).toEqual({ edits: 1, trail: [bodyFingerprint('a')] });
    // 'p' is not one of the 2 edits, so a body with that fingerprint is new.
    expect(nextEditTrail(state, 'p').edits).toBe(3);
  });

  it('ignores a trail that is not a list of strings', () => {
    const state = { edits: 4, trail: [1, 2] as unknown as string[] };
    expect(nextEditTrail(state, bodyFingerprint('a'))).toEqual({ edits: 5, trail: [bodyFingerprint('a')] });
  });

  it(`remembers the last ${EDIT_TRAIL_LIMIT} edits, and counts a return to an older one as new`, () => {
    const bodies = Array.from({ length: EDIT_TRAIL_LIMIT + 50 }, (_, i) => `body ${i}`);
    const long = run(bodies);
    expect(long.edits).toBe(EDIT_TRAIL_LIMIT + 50);
    expect(long.trail).toHaveLength(EDIT_TRAIL_LIMIT);

    // Edit 11 ('body 10') fell off the trail.
    expect(nextEditTrail(long, bodyFingerprint('body 10')).edits).toBe(EDIT_TRAIL_LIMIT + 51);
    // Edit 101 ('body 100') is still on it.
    expect(nextEditTrail(long, bodyFingerprint('body 100')).edits).toBe(101);
  });

  it('never counts fewer than 1 edit, nor grows by more than 1 an autosave (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'a ', ''), { minLength: 1, maxLength: 60 }),
      (bodies) => {
        let state: EditTrailState | null = null;
        for (const body of bodies) {
          const before = state?.edits ?? 0;
          state = nextEditTrail(state, bodyFingerprint(body));
          expect(state.edits).toBeGreaterThanOrEqual(1);
          expect(state.edits).toBeLessThanOrEqual(before + 1);
          expect(state.trail!.length).toBeLessThanOrEqual(state.edits);
        }
      },
    ));
  });

  it('agrees with the loop-erased path of states (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'a ', 'b '), { minLength: 1, maxLength: 80 }),
      (bodies) => {
        expect(run(bodies).edits).toBe(modelCount(bodies));
      },
    ));
  });

  it('agrees with the model for object bodies too (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.record({ text: fc.constantFrom('x', 'y', 'z'), rows: fc.nat({ max: 2 }) }), { minLength: 1, maxLength: 40 }),
      (bodies) => {
        expect(run(bodies).edits).toBe(modelCount(bodies.map((body) => JSON.stringify(body))));
      },
    ));
  });
});

describe('bodyFingerprint', () => {
  it('gives the same fingerprint for the same body', () => {
    expect(bodyFingerprint('SELECT * WHERE { ?s ?p ?o }')).toBe(bodyFingerprint('SELECT * WHERE { ?s ?p ?o }'));
    expect(bodyFingerprint({ a: 1, b: [2, 3] })).toBe(bodyFingerprint({ a: 1, b: [2, 3] }));
  });

  it('tells apart bodies that differ by one space or one character', () => {
    expect(bodyFingerprint('SELECT 1')).not.toBe(bodyFingerprint('SELECT 1 '));
    expect(bodyFingerprint('SELECT 1')).not.toBe(bodyFingerprint('SELECT 2'));
    expect(bodyFingerprint({ rows: [1] })).not.toBe(bodyFingerprint({ rows: [2] }));
  });

  it('reads a string body as its text, so a query and its JSON-quoted form differ', () => {
    expect(bodyFingerprint('a')).not.toBe(bodyFingerprint(JSON.stringify('a')));
  });

  it('gives 10,000 different bodies 10,000 different fingerprints', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i += 1) seen.add(bodyFingerprint(`SELECT ?s WHERE { ?s ?p ${i} }`));
    expect(seen.size).toBe(10_000);
  });

  it('reads null and undefined bodies without throwing', () => {
    expect(bodyFingerprint(null)).toBe(bodyFingerprint(undefined));
  });
});

describe('readTrail', () => {
  it('keeps a list of strings and drops anything else', () => {
    expect(readTrail(['a', 'b'])).toEqual(['a', 'b']);
    expect(readTrail([])).toEqual([]);
    expect(readTrail(undefined)).toBeUndefined();
    expect(readTrail('a')).toBeUndefined();
    expect(readTrail(['a', 1])).toBeUndefined();
  });
});
