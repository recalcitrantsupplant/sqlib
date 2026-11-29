/**
 * WebMCP for the whole app: the connection to the browser, and the tools that
 * exist on every screen.
 *
 * Called once from `app.vue`. It declares the global tools below. With the
 * `webmcp` feature flag on, it also looks for the browser's model context and
 * hands it the page tools (`lib/webmcp/pageTools.ts`). With the flag off, no
 * tool reaches the browser.
 * Work areas declare their own tools with `usePageTools`.
 *
 * Design: `docs/design/webmcp.md`.
 */
// @ts-ignore - Nuxt auto-imports
import { useRoute, useRouter, useRuntimeConfig } from '#imports';
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue';
import { authorizedFetch } from './authorizedFetch';
import { isInLibrary, useEntityKinds, type KindEntity } from './useEntityKinds';
import { useActiveLibrary } from './useActiveLibrary';
import { useBackendsStore } from './useBackendsStore';
import { useCallableDrafts, type DraftSection } from './useCallableDrafts';
import { useFeatureFlags } from './useFeatureFlags';
import { useScratchItems } from './useScratchItems';
import { useAgentHighlight } from './useAgentHighlight';
import { currentScreenReport, usePageTools } from './usePageTools';
import { findModelContext } from '../lib/webmcp/modelContext';
import { connectPageTools, disconnectPageTools, PageToolError, type PageTool } from '../lib/webmcp/pageTools';
import { NO_INPUT } from '../lib/webmcp/schema';
import { isRoutedSection, parseSectionRoute, ROUTED_SECTIONS, sectionPath, type RoutedSection } from '../lib/sectionRoutes';
import { sectionForItemType } from '../lib/railSections';
import type { SectionItemType } from '../lib/sections';

/** The kinds `library.search` and `records.get` know, with their API paths. */
export const RECORD_KINDS = {
  query: '/queries',
  queryGroup: '/query-groups',
  ruleSet: '/rule-sets',
  dataGraph: '/data-graphs',
  tupleSet: '/tuple-sets',
  argumentSet: '/argument-sets',
  test: '/tests',
} as const satisfies Partial<Record<SectionItemType, string>>;

export type RecordKind = keyof typeof RECORD_KINDS;
const KIND_NAMES = Object.keys(RECORD_KINDS) as RecordKind[];

/** The kinds `records.new` opens as scratch records, and their draft sections. */
const NEW_KINDS: Record<string, { section: DraftSection; route: RoutedSection }> = {
  query: { section: 'query', route: 'queries' },
  queryGroup: { section: 'group', route: 'queryGroups' },
  ruleSet: { section: 'rule', route: 'rules' },
  dataGraph: { section: 'dataGraph', route: 'dataGraphs' },
};

/** How long `screen.open` waits for the work area to load before it reports. */
const SETTLE_MS = 600;
/** When the page looks again for a model context that a host injects late. */
const RETRY_MS = [0, 500, 1500, 4000];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarizeEntity(kind: RecordKind, entity: KindEntity) {
  return {
    kind,
    id: entity.id,
    name: entity.name,
    description: entity.description ?? null,
    tags: entity.tags ?? [],
    version: entity.currentVersionNumber ?? null,
    section: sectionForItemType(kind),
  };
}

export function useWebMcp() {
  const { isEnabled } = useFeatureFlags();

  const route = useRoute();
  const router = useRouter();
  const config = useRuntimeConfig();
  const highlight = useAgentHighlight();
  const { activeLibrary, libraries, ensureLoaded, switchLibrary } = useActiveLibrary();
  const { entitiesOfKind, loadKind } = useEntityKinds();
  const backendsStore = useBackendsStore();
  const drafts = useCallableDrafts();

  const apiBase = () => String(config.public.apiBaseUrl ?? '').replace(/\/$/, '');

  function screen() {
    const parsed = parseSectionRoute(route.params ?? {}) ?? { section: null, id: null };
    const version = Number.parseInt(String(route.query?.version ?? ''), 10);
    const library = activeLibrary.value;
    return {
      path: route.path,
      section: route.path.startsWith('/notebook') ? 'notebook' : parsed.section,
      recordId: parsed.id,
      version: Number.isFinite(version) ? version : null,
      library: library ? { id: library.id, name: library.name } : null,
      open: currentScreenReport(),
      highlight: highlight.enabled.value,
    };
  }

  async function settle() {
    await nextTick();
    await sleep(SETTLE_MS);
  }

  async function getJson(path: string) {
    const response = await authorizedFetch(`${apiBase()}${path}`, { headers: { accept: 'application/json' } });
    if (response.status === 404) throw new PageToolError('No record has that id');
    if (!response.ok) throw new PageToolError(`The server answered ${response.status}`);
    return response.json();
  }

  const tools: PageTool[] = [
    {
      name: 'screen.get',
      title: 'Read the screen',
      description: 'Describe what is on screen: the section, the open record and its state, the editor text, the last error, and the active library. Call this first, and again after a change of screen.',
      inputSchema: NO_INPUT,
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: () => screen(),
    },
    {
      name: 'screen.open',
      title: 'Open',
      description: `Open a section, or a record in it. Sections: ${[...ROUTED_SECTIONS, 'notebook'].join(', ')}. A record id is an IRI from library.search, or a scratch id (urn:ui-temp:...). Returns the new screen.`,
      inputSchema: {
        type: 'object',
        properties: {
          section: { type: 'string', enum: [...ROUTED_SECTIONS, 'notebook'] },
          id: { type: 'string', minLength: 1 },
          version: { type: 'integer', minimum: 1 },
        },
        required: ['section'],
        additionalProperties: false,
      },
      target: (input) => `.rail-button[data-section="${String(input.section)}"]`,
      execute: async (input) => {
        const section = String(input.section);
        const query: Record<string, string> = {};
        if (activeLibrary.value) query.library = activeLibrary.value.id;
        if (typeof input.version === 'number') query.version = String(input.version);
        const path = section === 'notebook'
          ? '/notebook'
          : sectionPath({ section: isRoutedSection(section) ? section : null, id: typeof input.id === 'string' ? input.id : null });
        await router?.push({ path, query });
        await settle();
        return screen();
      },
    },
    {
      name: 'library.list',
      title: 'List libraries',
      description: 'List the libraries this person can see, and which one is active.',
      inputSchema: NO_INPUT,
      annotations: { readOnlyHint: true },
      execute: async () => {
        await ensureLoaded();
        return {
          active: activeLibrary.value?.id ?? null,
          libraries: libraries.value.map((library) => ({ id: library.id, name: library.name })),
        };
      },
    },
    {
      name: 'library.switch',
      title: 'Switch library',
      description: 'Make another library the active one. Search, new records and saves use the active library.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', minLength: 1 } },
        required: ['id'],
        additionalProperties: false,
      },
      target: () => '[data-testid="library-switcher"]',
      execute: async (input) => {
        await ensureLoaded();
        const id = String(input.id);
        if (!libraries.value.some((library) => library.id === id)) throw new PageToolError('No library has that id');
        switchLibrary(id);
        await settle();
        return screen();
      },
    },
    {
      name: 'library.search',
      title: 'Search the library',
      description: `Find saved records in the active library by words in the name or description, by tag, or by kind (${KIND_NAMES.join(', ')}). Returns ids to open with screen.open or read with records.get.`,
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          tag: { type: 'string' },
          kind: { type: 'string', enum: KIND_NAMES },
          limit: { type: 'integer', minimum: 1 },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: async (input) => {
        const library = activeLibrary.value?.id ?? null;
        const kinds = typeof input.kind === 'string' ? [input.kind as RecordKind] : KIND_NAMES;
        const words = typeof input.text === 'string' ? input.text.toLowerCase().split(/\s+/).filter(Boolean) : [];
        const tag = typeof input.tag === 'string' ? input.tag.toLowerCase() : null;
        const limit = typeof input.limit === 'number' ? input.limit : 25;
        await Promise.all(kinds.map((kind) => loadKind(kind, { library }).catch(() => undefined)));
        const found = kinds.flatMap((kind) => entitiesOfKind(kind)
          .filter((entity) => !library || isInLibrary(entity, library))
          .filter((entity) => {
            const haystack = `${entity.name} ${entity.description ?? ''}`.toLowerCase();
            return words.every((word) => haystack.includes(word));
          })
          .filter((entity) => !tag || (entity.tags ?? []).some((entry) => entry.toLowerCase() === tag))
          .map((entity) => summarizeEntity(kind, entity)));
        return { total: found.length, records: found.slice(0, limit) };
      },
    },
    {
      name: 'records.get',
      title: 'Read a record',
      description: `Read a saved record that is not open, by kind (${KIND_NAMES.join(', ')}) and id, or one of its versions by number. A query's text is on its versions.`,
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: KIND_NAMES },
          id: { type: 'string', minLength: 1 },
          version: { type: 'integer', minimum: 1 },
        },
        required: ['kind', 'id'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: (input) => {
        const base = RECORD_KINDS[input.kind as RecordKind];
        const id = encodeURIComponent(String(input.id));
        const version = typeof input.version === 'number' ? `/versions/${input.version}` : '';
        return getJson(`${base}/${id}${version}`);
      },
    },
    {
      name: 'backends.list',
      title: 'List backends',
      description: 'List the backends a query can run against: SPARQL endpoints and stores.',
      inputSchema: NO_INPUT,
      annotations: { readOnlyHint: true },
      execute: async () => {
        await backendsStore.loadBackends();
        return backendsStore.backends.value.map((backend) => ({
          id: backend.id,
          name: backend.name,
          description: backend.description ?? null,
        }));
      },
    },
    {
      name: 'records.new',
      title: 'New record',
      description: `Open a new, unsaved record (${Object.keys(NEW_KINDS).join(', ')}) and show it. Fill it with the tools of its screen, then save it.`,
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: Object.keys(NEW_KINDS) },
          name: { type: 'string', minLength: 1 },
        },
        required: ['kind'],
        additionalProperties: false,
      },
      target: (input) => `.rail-button[data-section="${NEW_KINDS[String(input.kind)]?.route ?? ''}"]`,
      execute: async (input) => {
        const target = NEW_KINDS[String(input.kind)]!;
        const created = useScratchItems(target.section).create(target.section === 'query' ? '' : null);
        if (typeof input.name === 'string') drafts.save({ ...created, name: input.name.trim() });
        const query: Record<string, string> = activeLibrary.value ? { library: activeLibrary.value.id } : {};
        await router?.push({ path: sectionPath({ section: target.route, id: created.id }), query });
        await settle();
        return screen();
      },
    },
  ];

  usePageTools(tools);

  /*
   * The tools above are declared whatever the flag says; they reach the
   * browser only through `connectPageTools`. A host can inject the model
   * context after load, so the page looks more than once.
   */
  function tryConnect() {
    if (!isEnabled('webmcp')) return;
    const context = findModelContext();
    if (context) connectPageTools(context);
  }

  let timers: ReturnType<typeof setTimeout>[] = [];
  onMounted(() => {
    timers = RETRY_MS.map((delay) => setTimeout(tryConnect, delay));
  });
  watch(() => isEnabled('webmcp'), (on) => {
    if (on) tryConnect();
    else disconnectPageTools();
  });
  onBeforeUnmount(() => {
    timers.forEach(clearTimeout);
    disconnectPageTools();
  });
}
