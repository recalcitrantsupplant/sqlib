/**
 * The draft lifecycle, checked for every section that drafts.
 *
 * `lib/entityLifecycle.ts` says "one model, every section", and its matrix
 * test checks the model. This checks the code the sections actually run: every
 * work area that keeps a saved entity's edits does it through
 * `useEntityDraft`, so the same rows run here once per section, over the real
 * drafts store and a stand-in editor. The section list is read from the work
 * areas' own source, so a section added there is covered without anyone
 * extending a table.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useEntityDraft, DRAFT_DEBOUNCE_MS } from '@/composables/useEntityDraft';
import { useCallableDrafts, CALLABLE_DRAFTS_STORAGE_KEY, type DraftSection } from '@/composables/useCallableDrafts';

const workAreaSources = import.meta.glob('/src/components/**/*.vue', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Every `section:` a work area passes to `useEntityDraft`. */
const SECTIONS = [...new Set(
  Object.values(workAreaSources).flatMap((source) =>
    [...source.matchAll(/useEntityDraft<[^>]*>\(\{\s*section:\s*'([a-zA-Z]+)'/g)].map((match) => match[1] as DraftSection),
  ),
)].sort();

/*
 * A string body: it is what a query's editor holds (the drafts store keeps a
 * query's body as its text), and every other section stores whatever it is
 * given, so one shape runs through all of them.
 */
const SAVED = 'saved body';

function harness(section: DraftSection, options: { enabled?: boolean } = {}) {
  const scope = effectScope();
  const body = ref(SAVED);
  const draft = scope.run(() => useEntityDraft<string>({
    section,
    id: () => `urn:sqlib:${section}:1`,
    enabled: () => options.enabled ?? true,
    libraryId: () => 'urn:sqlib:library:1',
    name: () => `A ${section}`,
    editorBody: () => body.value,
    applyBody: (next) => { body.value = next; },
    sources: body,
  }))!;
  draft.markSaved();
  return { scope, body, draft, store: useCallableDrafts() };
}

async function type(body: { value: string }, text: string) {
  body.value = text;
  await nextTick();
  await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);
}

describe('useEntityDraft — the lifecycle, per section', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    useCallableDrafts().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('finds the sections in the work areas', () => {
    // Ten versioned work areas draft through the shared lifecycle.
    expect(SECTIONS).toEqual(['argumentSet', 'bench', 'dataGraph', 'etl', 'group', 'ogcService', 'query', 'rule', 'test', 'tupleSet']);
  });

  describe.each(SECTIONS)('%s', (section) => {
    it('keeps typing as a draft layered on the saved entity, counting edits', async () => {
      const { scope, body, draft, store } = harness(section);
      await type(body, 'one');
      await type(body, 'two');

      const record = store.draftFor(`urn:sqlib:${section}:1`);
      expect(record).toMatchObject({ kind: 'draft', section, edits: 2, body: 'two' });
      expect(draft.editCount.value).toBe(2);
      scope.stop();
    });

    it('treats typing back to the saved body as an undo, not an edit', async () => {
      const { scope, body, store } = harness(section);
      await type(body, 'changed');
      await type(body, SAVED);

      expect(store.draftFor(`urn:sqlib:${section}:1`)).toBeNull();
      scope.stop();
    });

    it('does not count reading a record into the editor as typing', async () => {
      const { scope, body, draft, store } = harness(section);
      draft.hydrate(() => { body.value = 'a version read in'; });
      await nextTick();
      await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);

      expect(store.draftFor(`urn:sqlib:${section}:1`)).toBeNull();
      scope.stop();
    });

    it('puts the saved body back on Discard and drops the draft', async () => {
      const { scope, body, draft, store } = harness(section);
      await type(body, 'throw me away');

      draft.discardDraft();
      await nextTick();
      await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);

      expect(body.value).toBe(SAVED);
      expect(store.draftFor(`urn:sqlib:${section}:1`)).toBeNull();
      scope.stop();
    });

    it('restores the draft over the saved body when one is held', async () => {
      const { scope, body, draft } = harness(section);
      await type(body, 'kept');
      body.value = SAVED;

      expect(draft.restoreDraft()).toBe(true);
      expect(body.value).toBe('kept');
      scope.stop();
    });

    it('writes an edit still queued when the record closes', async () => {
      const { scope, body, draft, store } = harness(section);
      body.value = 'queued';
      await nextTick();
      draft.flushDraft();

      expect(store.draftFor(`urn:sqlib:${section}:1`)?.body).toBe('queued');
      scope.stop();
    });

    it('never drafts a scratch record', async () => {
      const { scope, body, store } = harness(section, { enabled: false });
      await type(body, 'scratch typing');

      expect(store.draftFor(`urn:sqlib:${section}:1`)).toBeNull();
      scope.stop();
    });

    it('survives storage refusing its draft: other sections\' drafts stay kept, and the state shows', async () => {
      const other: DraftSection = section === 'query' ? 'test' : 'query';
      const bystander = harness(other);
      await type(bystander.body, 'already kept');

      const realSetItem = localStorage.setItem.bind(localStorage);
      const full = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
        if (value.includes(`urn:sqlib:${section}:1`)) {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        return realSetItem(key, value);
      });

      const { scope, body, draft, store } = harness(section);
      await type(body, 'does not fit');

      expect(draft.notPersisted.value).toBe(true);
      expect(store.draftFor(`urn:sqlib:${section}:1`)?.body).toBe('does not fit');
      const kept = JSON.parse(localStorage.getItem(CALLABLE_DRAFTS_STORAGE_KEY) ?? '[]') as Array<{ basedOn: string }>;
      expect(kept.map((record) => record.basedOn)).toEqual([`urn:sqlib:${other}:1`]);

      full.mockRestore();
      scope.stop();
      bystander.scope.stop();
    });
  });
});

/*
 * The edit count is measured along the path of states (`lib/editTrail.ts`): an
 * edit back to an earlier state counts as that state's edit, and an edit back
 * to the saved body removes the draft. These rows run over every section, with
 * an id that can change, so switching records is covered too.
 */
function recordHarness(section: DraftSection) {
  const scope = effectScope();
  const id = ref(`urn:sqlib:${section}:a`);
  const body = ref(SAVED);
  const draft = scope.run(() => useEntityDraft<string>({
    section,
    id: () => id.value,
    enabled: () => true,
    libraryId: () => 'urn:sqlib:library:1',
    name: () => `A ${section}`,
    editorBody: () => body.value,
    applyBody: (next) => { body.value = next; },
    sources: body,
  }))!;
  draft.markSaved();
  const store = useCallableDrafts();
  /** Close this record and open another, as a work area does: flush, then read the next one in. */
  async function open(next: string, savedText: string) {
    draft.flushDraft();
    id.value = next;
    draft.hydrate(() => { body.value = savedText; });
    await nextTick();
    draft.markSaved();
    draft.restoreDraft();
    await nextTick();
  }
  /** Save a version, as a work area does: the draft goes, and the body becomes what is saved. */
  function save() {
    draft.cancelDraftSave();
    draft.removeDraft();
    draft.markSaved();
  }
  return { scope, id, body, draft, store, open, save };
}

describe('useEntityDraft — the edit count follows the state, per section', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    useCallableDrafts().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe.each(SECTIONS)('%s', (section) => {
    it('leaves the count as it was after a space is typed and deleted', async () => {
      const { scope, body, draft } = recordHarness(section);
      await type(body, 'one');
      await type(body, 'one two');
      expect(draft.editCount.value).toBe(2);

      await type(body, 'one two ');
      expect(draft.editCount.value).toBe(3);
      await type(body, 'one two');
      expect(draft.editCount.value).toBe(2);
      scope.stop();
    });

    it('counts a partial revert as the edit it goes back to, and counts on from there', async () => {
      const { scope, body, draft } = recordHarness(section);
      await type(body, 'a');
      await type(body, 'ab');
      await type(body, 'abc');
      await type(body, 'abcd');
      await type(body, 'ab');
      expect(draft.editCount.value).toBe(2);

      await type(body, 'abX');
      expect(draft.editCount.value).toBe(3);
      scope.stop();
    });

    it('removes the draft, and the count, when the edits go back to the saved body', async () => {
      const { scope, body, draft, store, id } = recordHarness(section);
      await type(body, 'a');
      await type(body, 'ab');
      await type(body, SAVED);
      expect(store.draftFor(id.value)).toBeNull();
      expect(draft.editCount.value).toBe(0);

      // The next edit starts a new draft at 1, with nothing left of the old one.
      await type(body, 'ab');
      expect(draft.editCount.value).toBe(1);
      scope.stop();
    });

    it('starts the count again after a save, measured against the new saved body', async () => {
      const { scope, body, draft, store, id, save } = recordHarness(section);
      await type(body, 'a');
      await type(body, 'ab');
      save();
      expect(draft.editCount.value).toBe(0);

      await type(body, 'abc');
      expect(draft.editCount.value).toBe(1);
      // 'a' was edit 1 of the old draft; on the new version it is a new edit.
      await type(body, 'a');
      expect(draft.editCount.value).toBe(2);
      // Back to the body just saved is no edit at all.
      await type(body, 'ab');
      expect(store.draftFor(id.value)).toBeNull();
      expect(draft.editCount.value).toBe(0);
      scope.stop();
    });

    it('keeps each record\'s count when the editor switches between records', async () => {
      const { scope, body, draft, store, open } = recordHarness(section);
      const a = `urn:sqlib:${section}:a`;
      const b = `urn:sqlib:${section}:b`;
      await type(body, 'a1');
      await type(body, 'a2');

      await open(b, 'b saved');
      expect(draft.editCount.value).toBe(0);
      await type(body, 'b1');
      expect(draft.editCount.value).toBe(1);

      await open(a, SAVED);
      expect(body.value).toBe('a2');
      expect(draft.editCount.value).toBe(2);
      await type(body, 'a1');
      expect(draft.editCount.value).toBe(1);

      expect(store.draftFor(b)?.edits).toBe(1);
      expect(store.draftFor(a)?.edits).toBe(1);
      scope.stop();
    });

    it('does not count an autosave that changed nothing', async () => {
      const { scope, body, draft } = recordHarness(section);
      await type(body, 'a');
      draft.persistDraft();
      draft.persistDraft();
      expect(draft.editCount.value).toBe(1);
      scope.stop();
    });

    it('keeps the trail through a reload, so an edit after it still goes back', async () => {
      const first = recordHarness(section);
      await type(first.body, 'a');
      await type(first.body, 'ab');
      first.scope.stop();

      useCallableDrafts().reload();
      const second = recordHarness(section);
      expect(second.draft.restoreDraft()).toBe(true);
      await nextTick();
      expect(second.draft.editCount.value).toBe(2);
      await type(second.body, 'a');
      expect(second.draft.editCount.value).toBe(1);
      second.scope.stop();
    });

    it('goes on counting a draft that a release before the trail wrote', async () => {
      const id = `urn:sqlib:${section}:a`;
      localStorage.setItem(CALLABLE_DRAFTS_STORAGE_KEY, JSON.stringify([{
        id: `urn:ui-temp:draft-of-${id}`,
        libraryId: 'urn:sqlib:library:1',
        type: 'query',
        kind: 'draft',
        section,
        name: `A ${section}`,
        description: null,
        queryString: section === 'query' ? 'old draft' : null,
        body: 'old draft',
        resultKind: 'BINDINGS',
        inputTuples: [],
        limitParameters: [],
        offsetParameters: [],
        outputs: [],
        basedOn: id,
        edits: 5,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      }]));
      useCallableDrafts().reload();

      const { scope, body, draft } = recordHarness(section);
      expect(draft.restoreDraft()).toBe(true);
      await nextTick();
      expect(draft.editCount.value).toBe(5);
      await type(body, 'old draft!');
      expect(draft.editCount.value).toBe(6);
      await type(body, 'old draft');
      // The 'old draft' state is edit 5, but the old release did not record it.
      expect(draft.editCount.value).toBe(7);
      await type(body, 'old draft!');
      expect(draft.editCount.value).toBe(6);
      scope.stop();
    });
  });
});

describe('useEntityDraft — a fingerprint of its own', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    useCallableDrafts().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts two bodies with the same fingerprint as the same state', async () => {
    const scope = effectScope();
    const body = ref({ text: 'saved', at: 0 });
    const draft = scope.run(() => useEntityDraft<{ text: string; at: number }>({
      section: 'group',
      id: () => 'urn:sqlib:group:1',
      enabled: () => true,
      libraryId: () => null,
      name: () => 'A group',
      editorBody: () => body.value,
      applyBody: (next) => { body.value = next; },
      sources: body,
      // Positions are rounded, as the group canvas rounds them.
      fingerprint: () => `${body.value.text}|${Math.round(body.value.at)}`,
    }))!;
    draft.markSaved();

    body.value = { text: 'one', at: 10.2 };
    await nextTick();
    await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);
    body.value = { text: 'two', at: 10.2 };
    await nextTick();
    await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);
    expect(draft.editCount.value).toBe(2);

    // The body differs from edit 1 in an unrounded position only.
    body.value = { text: 'one', at: 10.4 };
    await nextTick();
    await vi.advanceTimersByTimeAsync(DRAFT_DEBOUNCE_MS + 10);
    expect(draft.editCount.value).toBe(1);
    scope.stop();
  });
});
