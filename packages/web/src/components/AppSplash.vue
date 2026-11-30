<template>
  <!--
    The screen the app opens on, before a section is picked.

    Three reading zones in one column — type, browse, catch up. The field owns
    the top of the screen, because the fastest way into a library you know is to
    name the thing you want; the grid says what this library holds, in the rail's
    own order; and the log at the foot says what has moved lately, in one wide
    column where long names have room.

    The libraries themselves are one card in that grid rather than a list down
    the page. A deployment has a handful of them and you pick one and forget it,
    so the list opens from its card rather than occupying the screen in front of
    everyone who already knows which library they are in.
  -->
  <div class="splash" data-testid="app-splash">
    <div class="splash-inner">
      <header class="cold-open">
        <h1 class="wordmark">SQLIB</h1>
        <p class="standfirst">
          <span v-if="isPending(inventoryStatus)" class="standfirst-pending" aria-busy="true" />
          <template v-else-if="activeLibraryName">
            {{ activeLibraryName }} · {{ totalItems }} {{ totalItems === 1 ? 'item' : 'items' }} ·
            <button
              type="button"
              class="standfirst-action"
              title="The library compiled, to run with no sqlib server: a bundle for the CLI, or a runnable page"
              data-testid="splash-export"
              @click="exportOpen = true"
            >Export…</button>
          </template>
          <template v-else>
            A library of SPARQL queries, groups, rule sets and the inputs they run on.
          </template>
        </p>
        <!--
          A button drawn as a field, not a field: what it opens is the command
          palette, which has its own input and its own matching. A second search
          box here would be a second thing to keep in step with it.
        -->
        <button
          type="button"
          class="command-field"
          data-testid="splash-command-field"
          :title="`Open the command palette (${paletteBinding})`"
          @click="openPalette"
        >
          <Search :size="16" class="command-icon" />
          <span class="command-placeholder">Run, open or create anything…</span>
          <span class="command-key">{{ paletteBinding }}</span>
        </button>
        <SplashLatencyNotice />
      </header>

      <section class="grid" aria-label="What this library holds">
        <SplashCountCard
          label="Libraries"
          :title="librariesTitle"
          :icon="Library"
          :count="isPending(librariesStatus) ? undefined : libraries.length"
          family="axis"
          to
          data-testid="splash-libraries"
          :aria-expanded="librariesOpen"
          @open="librariesOpen = !librariesOpen"
        />
        <SplashCountCard
          v-for="card in cards"
          :key="card.section"
          :label="card.label"
          :title="card.title"
          :icon="card.icon"
          :count="card.count"
          :family="card.family"
          :to="card.enabled"
          :disabled="!card.enabled"
          :data-testid="`splash-section-${card.section}`"
          @open="emit('select', card.section)"
        />
      </section>

      <!--
        Rename and delete live here because the tree they used to live on is
        gone and nothing else offers them. This is a holding place, not a claim
        that the landing screen is where a library is managed.
      -->
      <section v-if="librariesOpen" class="block" data-testid="splash-libraries-panel">
        <SectionLabel as="h2">Libraries</SectionLabel>
        <EmptyState v-if="libraries.length === 0" size="sm" title="No libraries yet" />
        <ul v-else class="libraries">
          <li v-for="library in libraries" :key="library.id" class="library-row">
            <button
              type="button"
              class="library-open"
              :title="`Make ${library.name} the active library`"
              :data-testid="`splash-library-${library.id}`"
              @click="switchLibrary(library.id)"
            >
              <span class="library-name">
                {{ library.name }}
                <Check v-if="library.id === activeLibraryId" :size="12" class="library-active" />
              </span>
              <span v-if="library.description" class="library-description">
                {{ libraryDescriptionSummary(library.description) }}
              </span>
            </button>
            <div class="library-actions">
              <button
                type="button"
                class="row-action"
                :title="`Manage ${library.name}`"
                :data-testid="`splash-library-manage-${library.id}`"
                @click="manageLibrary(library.id)"
              >
                <Settings2 :size="13" />
              </button>
            </div>
            <div v-if="!isReadOnly" class="library-actions">
              <button
                type="button"
                class="row-action"
                title="Rename this library"
                :data-testid="`splash-library-edit-${library.id}`"
                @click="emit('edit-library', { libraryId: library.id, libraryName: library.name })"
              >
                <Pencil :size="13" />
              </button>
              <button
                type="button"
                class="row-action row-action--danger"
                title="Delete this library"
                :data-testid="`splash-library-delete-${library.id}`"
                @click="emit('delete-library', { libraryId: library.id, libraryName: library.name })"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </li>
        </ul>
        <button
          v-if="!isReadOnly"
          type="button"
          class="new-library"
          data-testid="splash-library-create"
          @click="emit('create-library')"
        >
          <Plus :size="13" /> New library
        </button>
      </section>

      <SplashActivityLog :entries="activity" :status="inventoryStatus" @open="openEntity" />

      <!--
        The library's default backend, editable where the library is: the strip
        below states it as a fact, and on a deployment that can write it is a
        fact you can change in place rather than through the library dialog.
      -->
      <div v-if="canEditLibraryBackend" class="library-backend" data-testid="splash-default-backend">
        <StatusBadge
          :tone="backendFact?.tone ?? 'neutral'"
          size="xs"
          :dot="!!backendFact"
          :title="backendFact?.title ?? 'This library has no default backend'"
          data-testid="splash-backend"
        >
          Default backend
        </StatusBadge>
        <div class="library-backend-select">
          <!--
            Keyed on the label: the backend list can land after the library,
            and the combobox only redraws its text when the value changes, so
            without this it would go on showing the id it first fell back to.
          -->
          <SearchSelect
            :key="backendLabel(currentBackendId)"
            test-id="splash-default-backend-select"
            aria-label="Default backend of this library"
            placeholder="None"
            empty-label="None"
            :model-value="pendingBackend ?? currentBackendId"
            :options="libraryBackendOptions"
            :disabled="savingBackend"
            @update:model-value="pickLibraryBackend"
          />
        </div>
      </div>

      <SplashStatusStrip :backend="canEditLibraryBackend ? null : backendFact" :tests="testsFact" />
    </div>

    <LibraryExportDialog
      v-if="activeLibraryId"
      v-model:open="exportOpen"
      :library-id="activeLibraryId"
      :library-name="activeLibraryName ?? 'library'"
    />

    <AlertDialog v-model:open="backendConfirmOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Change the default backend of “{{ activeLibraryName }}”?</AlertDialogTitle>
          <AlertDialogDescription>{{ backendConfirmMessage }}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel @click="cancelBackendChange">Keep {{ backendLabel(currentBackendId) }}</AlertDialogCancel>
          <AlertDialogAction data-testid="confirm-library-backend" @click="confirmBackendChange">
            Change it
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>

<script setup lang="ts">
/**
 * Enabled and disabled are told apart by tone alone, deliberately.
 *
 * A row of badges reading "enabled" next to every card would be a column of
 * the same word repeated, and the exceptions are what the reader is looking
 * for. A disabled section keeps its place in rail order so the grid is the
 * same shape on every deployment, and shows an em dash where its count would
 * be: zero is a fact about a library, "not in this deployment" is not.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { Check, Library, Pencil, Plus, Search, Settings2, Trash2 } from '@lucide/vue';
import { useRouter } from '#imports';
import { toast } from 'vue-sonner';
import { EPHEMERAL_BACKEND_ID } from '@sparql-query-lib/types';
import { libraryDescriptionSummary } from '../lib/libraryDescription';
import SectionLabel from './shared/SectionLabel.vue';
import SearchSelect from './shared/SearchSelect.vue';
import StatusBadge from './shared/StatusBadge.vue';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import EmptyState from './shared/EmptyState.vue';
import LibraryExportDialog from './LibraryExportDialog.vue';
import SplashCountCard from './splash/SplashCountCard.vue';
import SplashActivityLog from './splash/SplashActivityLog.vue';
import SplashStatusStrip, { type StripFact } from './splash/SplashStatusStrip.vue';
import SplashLatencyNotice from './splash/SplashLatencyNotice.vue';
import { RAIL_ENTRIES } from '../lib/railEntries';
import type { RailSection } from '../lib/railSections';
import { formatBinding } from '../lib/keys';
import { useFeatureFlags } from '../composables/useFeatureFlags';
import { useActiveLibrary } from '../composables/useActiveLibrary';
import { useDeploymentMode } from '../composables/useDeploymentMode';
import { useCommandPalette } from '../composables/useCommandPalette';
import { useLibraryInventory, type ActivityEntry } from '../composables/useLibraryInventory';
import { useBackendsStore } from '../composables/useBackendsStore';
import { backendDisplayName } from '@/lib/backendLabels';
import { isBrowserBackendId } from '../composables/useBrowserBackends';
import { useLibrariesStore } from '../composables/useLibrariesStore';
import { useBackendProbes, type BackendHealth } from '../composables/useBackendProbes';
import { useTestsStore } from '../composables/useTestsStore';
import { isInLibrary } from '../composables/useEntityKinds';
import { useApiClient } from '@/composables/useApiClient';
import type { ListSection } from '../lib/sections';
import { combineStatus, isPending } from '../lib/loadState';

const emit = defineEmits<{
  (e: 'select', section: RailSection): void;
  (e: 'open-entity', payload: { section: ListSection; id: string }): void;
  (e: 'create-library'): void;
  (e: 'edit-library', payload: { libraryId: string; libraryName: string }): void;
  (e: 'delete-library', payload: { libraryId: string; libraryName: string }): void;
}>();

const router = useRouter();

/** The Library page for one library, which becomes the active one. */
function manageLibrary(id: string) {
  void router?.push({ path: '/library', query: { library: id } });
}

const { isEnabled } = useFeatureFlags();
const { libraries, librariesStatus, activeLibraryId, activeLibraryName, switchLibrary, ensureLoaded } = useActiveLibrary();
const { isReadOnly, ensureLoaded: ensureDeploymentMode } = useDeploymentMode();
const { openPalette } = useCommandPalette();
const { counts, totalItems, activity, status: countsStatus, load: loadInventory } = useLibraryInventory(activeLibraryId);
/** The library and what it holds. Until both answer, counts and the log are placeholders. */
const inventoryStatus = computed(() => combineStatus(librariesStatus.value, countsStatus.value));
const backendsStore = useBackendsStore();
const librariesStore = useLibrariesStore();
const { healthFor, loadProbes } = useBackendProbes();
const testsStore = useTestsStore();

const librariesOpen = ref(false);
const exportOpen = ref(false);

const paletteBinding = computed(() => formatBinding('Mod+k'));

const librariesTitle = computed(() =>
  librariesOpen.value ? 'Hide the libraries' : 'Every library on this deployment',
);

/**
 * The grid, in the order the mockup settles on: what the library defines, then
 * the backends it runs against and the inputs it keeps, then what judges it.
 *
 * It is the rail's order with one move — Backends, which the rail keeps below a
 * divider because it is account-level, heads the second row here for the same
 * reason: it is where the inputs start.
 *
 * MCP is left out, as Build was before it. It is a screen rather than a
 * section, and it is about this deployment's MCP server rather than about
 * anything the library holds, so it has nothing to count in a grid of library
 * contents.
 */
const CARD_ORDER: RailSection[] = [
  'notebooks', 'queries', 'queryGroups', 'ogcServices', 'rules', 'etl',
  'backends', 'dataGraphs', 'tupleSets', 'argumentSets',
  'tests', 'benchmarks',
];

const FAMILY_OF: Record<RailSection, 'definition' | 'input' | 'evidence' | 'axis'> = {
  notebooks: 'definition',
  queries: 'definition',
  queryGroups: 'definition',
  rules: 'definition',
  etl: 'definition',
  ogcServices: 'definition',
  mcp: 'definition',
  backends: 'axis',
  access: 'axis',
  dataGraphs: 'input',
  tupleSets: 'input',
  argumentSets: 'input',
  tests: 'evidence',
  benchmarks: 'evidence',
};

/*
 * Notebooks are saved entities, but not a list section, so the inventory does
 * not count them. A failed list leaves the card without a number.
 */
const apiClient = useApiClient();
const notebookCount = ref<number | null | undefined>(undefined);

async function loadNotebookCount() {
  const library = activeLibraryId.value;
  if (!library || !isEnabled('notebook')) {
    notebookCount.value = null;
    return;
  }
  notebookCount.value = undefined;
  try {
    const notebooks = await apiClient.listNotebooks({ library });
    if (activeLibraryId.value === library) notebookCount.value = notebooks.length;
  } catch {
    notebookCount.value = null;
  }
}

watch(activeLibraryId, () => { void loadNotebookCount(); });

const cards = computed(() =>
  CARD_ORDER.map((section) => {
    const entry = RAIL_ENTRIES.find((candidate) => candidate.section === section)!;
    const enabled = entry.feature === null || isEnabled(entry.feature);
    const count = section === 'notebooks' ? notebookCount.value : counts.value[section] ?? null;
    return {
      section,
      label: entry.label,
      title: enabled ? entry.title : `${entry.title} — not enabled in this deployment`,
      icon: entry.icon,
      family: FAMILY_OF[section],
      count: !enabled ? null : isPending(inventoryStatus.value) ? undefined : count,
      enabled,
    };
  }),
);

/** Which store this library talks to, and whether it answered last time we asked. */
const TONE_OF_HEALTH: Record<BackendHealth, StripFact['tone']> = {
  healthy: 'success',
  slow: 'warning',
  unreachable: 'danger',
  never_probed: 'neutral',
};

const backendFact = computed<StripFact | null>(() => {
  const id = libraries.value.find((library) => library.id === activeLibraryId.value)?.defaultBackend;
  if (!id) return null;
  const backend = backendsStore.backends.value.find((candidate) => candidate.id === id);
  if (!backend) return null;
  const health = healthFor(id);
  return {
    label: backend.name,
    title: `Default backend — ${backend.backendType}, last probe: ${health.replace('_', ' ')}`,
    tone: TONE_OF_HEALTH[health],
  };
});

/* ------------------------------------------------------------------ *
 * The library's default backend, in place
 * ------------------------------------------------------------------ */

const activeLibrary = computed(
  () => libraries.value.find((library) => library.id === activeLibraryId.value) ?? null,
);
const currentBackendId = computed(() => activeLibrary.value?.defaultBackend ?? null);

/* The same rule as the rename and delete buttons above: a read-only deployment writes nothing. */
const canEditLibraryBackend = computed(() => !!activeLibrary.value && !isReadOnly.value);

/*
 * The library dialog's list: no in-memory store (an ephemeral backend cannot be
 * a library default), and no browser backends, which the server has never heard
 * of. Whatever the library points at now stays listed, so an unknown id shows
 * as itself rather than as None.
 */
const libraryBackendOptions = computed(() => {
  const options = backendsStore.backends.value
    .filter((backend) => backend.id !== EPHEMERAL_BACKEND_ID && !isBrowserBackendId(backend.id))
    .map((backend) => ({ value: backend.id, label: backend.name }));
  const current = currentBackendId.value;
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: backendDisplayName(current, backendsStore.backends.value, backendsStore.loaded?.value ?? false) });
  }
  return options;
});

function backendLabel(id: string | null): string {
  if (!id) return 'None';
  return backendDisplayName(id, backendsStore.backends.value, backendsStore.loaded?.value ?? false);
}

const pendingBackend = ref<string | null>(null);
const savingBackend = ref(false);
const backendConfirmOpen = ref(false);

const backendConfirmMessage = computed(() => {
  const from = backendLabel(currentBackendId.value);
  const next = pendingBackend.value;
  if (!next) {
    return `This will clear the library's default backend, ${from}. `
      + 'Queries without their own default will have no backend until one is picked.';
  }
  const to = backendLabel(next);
  return `This will change the library's default backend from ${from} to ${to}. `
    + `Queries without their own default will run on ${to}.`;
});

/**
 * Setting a default where there was none just saves; replacing or clearing one
 * moves every query that leans on it, so that asks first.
 */
function pickLibraryBackend(value: string) {
  const next = value || null;
  if (next === currentBackendId.value) return;
  pendingBackend.value = next;
  if (currentBackendId.value) {
    backendConfirmOpen.value = true;
    return;
  }
  void saveLibraryBackend(next);
}

function cancelBackendChange() {
  pendingBackend.value = null;
}

/* Escape or a click outside is a Cancel too; the picker goes back to what is saved. */
watch(backendConfirmOpen, (open) => {
  if (!open && !savingBackend.value) pendingBackend.value = null;
});

function confirmBackendChange() {
  void saveLibraryBackend(pendingBackend.value);
}

/**
 * The library dialog's save, with the record re-read first: that refreshes the
 * If-Match the update sends and carries the name and description through
 * unchanged, so this one field cannot overwrite an edit made elsewhere.
 */
async function saveLibraryBackend(next: string | null) {
  const library = activeLibrary.value;
  if (!library) return;
  savingBackend.value = true;
  try {
    const loaded = await librariesStore.fetchLibrary(library.id);
    await librariesStore.updateLibrary(library.id, { ...loaded.form, defaultBackend: next });
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to change the default backend');
  } finally {
    savingBackend.value = false;
    pendingBackend.value = null;
  }
}

/**
 * The verdicts this browser holds, as one line.
 *
 * `lastRunByTest` is a board rather than a history — one verdict per test, kept
 * in this browser (`lib/testRunCache.ts`) — so the line is omitted entirely
 * until something has been run here. A pass rate over no runs would read as
 * "nothing is passing".
 */
const testsFact = computed<StripFact | null>(() => {
  const library = activeLibraryId.value;
  if (!library) return null;
  const tests = testsStore.tests.value.filter((test) => isInLibrary(test, library));
  const judged = tests.filter((test) => testsStore.lastRunByTest.value[test.id]);
  if (judged.length === 0) return null;
  const passed = judged.filter((test) => testsStore.lastRunByTest.value[test.id]?.passed).length;
  return {
    label: `${passed}/${judged.length} passing`,
    title: `The last verdict held in this browser for ${judged.length} of ${tests.length} tests`,
    tone: passed === judged.length ? 'success' : 'danger',
  };
});

function openEntity(entry: ActivityEntry) {
  emit('open-entity', { section: entry.section, id: entry.id });
}

onMounted(() => {
  void ensureLoaded();
  void ensureDeploymentMode();
  void loadInventory();
  void loadNotebookCount();
  void loadProbes();
  if (backendsStore.backends.value.length === 0) void backendsStore.loadBackends();
});
</script>

<style scoped>
.splash {
  height: 100%;
  overflow-y: auto;
  background: var(--surface-raised);
}

/* A reading column, centred, wide enough for six cards across: the grid is the
   widest thing on the page and everything else lines up with it. */
.splash-inner {
  max-width: 960px;
  margin: 0 auto;
  padding: var(--space-8) var(--space-6);
  display: flex;
  flex-direction: column;
  gap: var(--space-7);
}

/* The cold open: two lines and a field, centred, with room above and below so
   nothing else competes for the top of the screen. */
.cold-open {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-8) 0 var(--space-5);
}

.wordmark {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-hero-fluid);
  font-weight: var(--weight-semibold);
  letter-spacing: 0.02em;
  color: var(--ink);
}

.standfirst {
  margin: 0;
  color: var(--ink-muted);
  font-size: var(--text-body-lg);
  text-align: center;
}

.standfirst-pending {
  display: inline-block;
  width: 18ch;
  height: 0.9em;
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  opacity: 0.6;
}

.standfirst-action {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.command-field {
  /* Taller than a control, because it is the one thing on the screen you are
     meant to reach for first. Named rather than inline: it aligns with the
     block, not with the control scale. */
  --splash-field-h: 44px;

  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: 100%;
  max-width: 560px;
  height: var(--splash-field-h);
  margin-top: var(--space-2);
  padding: 0 var(--space-5);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  background: var(--surface);
  font-family: inherit;
  cursor: pointer;
}

.command-field:hover,
.command-field:focus-visible {
  border-color: var(--action-border);
}

.command-icon {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.command-placeholder {
  color: var(--ink-muted);
  font-size: var(--text-content);
}

.command-key {
  margin-left: auto;
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: var(--text-micro);
}

/*
 * Six across, which is what makes the rows read as the three families: the
 * libraries and what this one defines, then the backends and the inputs, then
 * the evidence. Below the width six cards can hold a label in, it falls back to
 * as many as fit.
 */
.grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--space-3);
}

@media (max-width: 900px) {
  .grid {
    grid-template-columns: repeat(auto-fit, minmax(var(--grid-5), 1fr));
  }
}

.block {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.libraries {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.library-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  background: var(--surface);
}

.library-open {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: none;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.library-name {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow: hidden;
  color: var(--ink);
  font-size: var(--text-body);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.library-active {
  flex-shrink: 0;
  color: var(--action);
}

/* One line, ellipsised. A library description is a paragraph in places, and
   the row is a row. */
.library-description {
  overflow: hidden;
  color: var(--ink-muted);
  font-size: var(--text-micro);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.library-actions {
  flex-shrink: 0;
  display: flex;
  gap: var(--space-1);
}

.row-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--control-h-sm);
  height: var(--control-h-sm);
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
}

.row-action:hover,
.row-action:focus-visible {
  border-color: var(--border-default);
  background: var(--surface-subtle);
  color: var(--ink);
}

.row-action--danger:hover,
.row-action--danger:focus-visible {
  color: var(--danger);
}

.new-library {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--control-h);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink-secondary);
  font-family: inherit;
  font-size: var(--text-body);
  cursor: pointer;
}

.library-backend {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.library-backend-select {
  width: 240px;
  max-width: 100%;
}

.new-library:hover,
.new-library:focus-visible {
  border-color: var(--border-strong);
  color: var(--ink);
}
</style>
