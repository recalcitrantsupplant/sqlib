/**
 * The count of unsaved edits on a draft, measured along the path of states.
 *
 * A draft counts one edit for each autosave. Each autosave also records a
 * fingerprint of the body it wrote, in `trail`. When an autosave writes a body
 * that an earlier autosave of the same draft wrote, the draft goes back to that
 * edit: the count becomes that edit's number, and the later fingerprints are
 * dropped. Typing a space and then deleting it therefore leaves the count where
 * it was before the space. A body equal to the saved version is the edit-0
 * case, and the work areas handle it already: they remove the draft
 * (`composables/useEntityDraft.ts`).
 *
 * - The trail holds fingerprints, not bodies, so a large data graph does not
 *   fill browser storage with copies of itself.
 * - The trail keeps the last `EDIT_TRAIL_LIMIT` edits. A return to an edit older
 *   than that counts as a new edit.
 * - A draft written before the trail existed has `edits` and no trail. Its
 *   earlier edits count as they are, and the trail starts at the next edit.
 * - An autosave whose body equals the last autosave's body leaves the count as
 *   it is.
 */

/** How many of the latest edits the trail remembers. */
export const EDIT_TRAIL_LIMIT = 200;

export interface EditTrailState {
  edits: number;
  /** Fingerprints of the bodies of the latest edits, oldest first. */
  trail?: string[];
}

/**
 * A 53-bit hash of the body's JSON text, in base 36.
 *
 * The algorithm is cyrb53. Two different bodies with the same hash would make
 * the count drop to the earlier edit's number. The draft body itself is not
 * changed, so the effect is on the count only.
 */
export function bodyFingerprint(body: unknown): string {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? null);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}

/** Read a stored trail; anything that is not a list of strings reads as empty. */
export function readTrail(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every((entry) => typeof entry === 'string') ? (value as string[]) : undefined;
}

/**
 * The count and trail after an autosave of a body with this fingerprint.
 *
 * `previous` is the draft before the autosave, or null when this autosave
 * creates the draft. The result always counts at least 1 edit.
 */
export function nextEditTrail(
  previous: EditTrailState | null | undefined,
  fingerprint: string,
): { edits: number; trail: string[] } {
  const edits = Number.isInteger(previous?.edits) && (previous?.edits ?? 0) > 0 ? previous!.edits : 0;
  const stored = readTrail(previous?.trail) ?? [];
  // trail[i] is the body of edit number (base + i + 1). A trail longer than
  // the count is inconsistent; only its last `edits` entries can be real.
  const kept = stored.slice(Math.max(0, stored.length - edits));
  const base = edits - kept.length;

  const at = kept.indexOf(fingerprint);
  if (at >= 0) return { edits: base + at + 1, trail: kept.slice(0, at + 1) };

  const trail = [...kept, fingerprint];
  return { edits: edits + 1, trail: trail.slice(Math.max(0, trail.length - EDIT_TRAIL_LIMIT)) };
}
