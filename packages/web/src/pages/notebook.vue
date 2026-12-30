<template>
  <div class="notebook-layout">
    <AppNavRail active-section="notebooks" @select="handleRailSelect" @home="goHome" />

    <!--
      A notebook is an asset like every other one the rail lists, so it is
      opened from the same list component the other sections use: saved
      notebooks from the library, and scratch ones this browser holds.
    -->
    <!--
      On a phone the list is a drawer, opened from the header, so the document
      keeps the width. On a wider screen the wrapper takes no box of its own.
    -->
    <div class="list-pane" :class="{ 'list-pane--open': phoneListOpen }" data-testid="notebook-list-pane">
    <EntityListSidebar
      ref="notebookSidebar"
      section="notebooks"
      section-label="Notebooks"
      item-noun="notebook"
      item-noun-plural="notebooks"
      :saved="documents.saved.value"
      :status="documents.status.value"
      :scratch="scratchRecords"
      :selection="sidebarSelection"
      :supports-saved="true"
      :supports-scratch="true"
      @select-saved="openSavedDocument"
      @select-scratch="openDocument"
      @create-scratch="createDocument"
      @discard-scratch="documents.remove"
    />
    </div>
    <div v-if="phoneListOpen" class="list-scrim" aria-hidden="true" @click="phoneListOpen = false"></div>

    <!--
      Kept beside the document even when it is empty, the way the mockup has
      it: the two lists are what the screen promises — what this notebook says,
      and what it has produced — and a rail that appears once you have enough
      cells is a rail you learn about by accident.
    -->
    <main v-if="!landed" class="page" data-testid="notebook-pending">
      <LoadingRows size="md" :rows="6" />
    </main>
    <main v-else class="page">
      <!--
        The same bar every other work area opens with: the name, the scratch,
        version and unsaved chips, Discard and Save vN. The name and Delete
        are in the Details tab, as on a query.
      -->
      <header class="page-header">
        <Button
          class="phone-only"
          size="icon-sm"
          variant="ghost"
          aria-label="Notebooks"
          data-testid="notebook-phone-list"
          @click="phoneListOpen = !phoneListOpen"
        >
          <PanelLeft :size="14" />
        </Button>
        <SaveBar
          class="page-save-bar"
          :title="nb.notebook.value.title"
          noun="notebook"
          :is-scratch="documents.openKind.value !== 'saved'"
          :current-version-number="documents.versionNumber.value ?? null"
          :edit-count="documents.isSaved.value ? documents.editCount.value : 0"
          :saving="documents.saving.value"
          :can-save="canSaveDocument"
          :needs-name="nb.notebook.value.title === UNTITLED_NOTEBOOK"
          :show-format="false"
          :show-diff="false"
          :show-edit="false"
          :show-more="false"
          @save="saveDocument"
          @needs-name="showDetails(true)"
          @discard="documents.discard()"
        >
          <template #status>
            <span v-if="activeLibrary" class="chip" data-testid="notebook-library-chip">{{ activeLibrary.name }}</span>
          </template>
        </SaveBar>
      </header>

      <!--
        Run all at the head of the row under the bar, where Run sits on every
        other screen; what the notebook can become or be read from follows it.
      -->
      <RunBar
        class="page-run-bar"
        run-label="Run all"
        :running="running"
        :run-disabled="!hasRunCells"
        run-title="Run every cell from the top, stopping at the first that fails"
        data-testid="notebook-run-row"
        @run="runAll"
      >
        <template #trailing>
          <div class="page-actions">
            <button type="button" class="btn-compact" data-testid="notebook-export" @click="exportDocument">
              <Download :size="12" /> Export
            </button>
            <button
              v-if="isEnabled('queryGroups')"
              type="button"
              class="btn-compact"
              :disabled="!hasRunCells"
              data-testid="notebook-promote"
              @click="openPromote"
            >
              <Workflow :size="12" /> Promote to group
            </button>
            <button type="button" class="btn-compact" data-testid="notebook-import" @click="fileInput?.click()">
              <Upload :size="12" /> Import
            </button>
          </div>
        </template>
      </RunBar>
      <input
        ref="fileInput"
        class="visually-hidden"
        type="file"
        accept=".sqlibnb,application/json"
        aria-label="Open a notebook file"
        @change="importDocument"
      />

      <div class="page-strip">
        <span v-if="backendLabel">Runs go to <strong>{{ backendLabel }}</strong> — library default</span>
        <span>{{ nb.notebook.value.cells.length }} cells</span>
        <span>floating · tracks current versions</span>
        <span v-if="documents.savedAt.value && (documents.openKind.value === 'scratch' || documents.editCount.value > 0)" data-testid="notebook-saved-note">edits kept in this browser</span>
      </div>

      <p v-if="notice" class="notice notice--error" data-testid="notebook-notice">{{ notice }}</p>
      <p v-if="documents.loadError.value" class="notice notice--error" data-testid="notebook-list-error">
        The library's saved notebooks could not be listed: {{ documents.loadError.value }}
      </p>
      <p v-if="promotedGroup" class="notice" data-testid="notebook-promoted">
        Promoted to the query group
        <NuxtLink :to="promotedGroup.path">{{ promotedGroup.name }}</NuxtLink>.
      </p>

      <div ref="pageRow" class="page-row" :class="{ resizing: isResizingInspector }">
        <div class="page-body" :style="{ width: inspectorCollapsed ? 'calc(100% - 48px)' : `${documentWidth}%` }">
          <div class="measure">
            <template v-if="nb.notebook.value.cells.length > 0">
              <div
                v-for="(cell, index) in nb.notebook.value.cells"
                :id="`cell-${cell.id}`"
                :key="cell.id"
                class="slot"
                :class="{
                  'slot--dragging': draggingId === cell.id,
                  'slot--drop-above': dropIndex === index && draggingIndex !== null && index < draggingIndex,
                  'slot--drop-below': dropIndex === index && draggingIndex !== null && index > draggingIndex,
                }"
                @dragover="onDragOver($event, index)"
                @drop="onDrop($event, index)"
                @keydown.alt.up="onMoveKey($event, cell.id, -1)"
                @keydown.alt.down="onMoveKey($event, cell.id, 1)"
              >
                <!--
                  Drag to reorder; the handle also takes the arrow keys, and
                  Alt+Up / Alt+Down move the cell that has focus.
                -->
                <button
                  type="button"
                  class="slot__handle"
                  draggable="true"
                  :aria-label="`Move cell ${index + 1}. Drag, or use the arrow keys.`"
                  title="Drag to move. Arrow keys, or Alt+Up / Alt+Down in the cell, also move it."
                  :data-testid="`notebook-drag-${cell.id}`"
                  @dragstart="onDragStart($event, cell.id)"
                  @dragend="onDragEnd"
                  @keydown.up.prevent="moveAndFocus(cell.id, -1)"
                  @keydown.down.prevent="moveAndFocus(cell.id, 1)"
                >
                  <GripVertical :size="12" />
                </button>
                <NotebookMarkdownCell
                  v-if="cell.kind === 'markdown'"
                  :cell="cell"
                  :index="index + 1"
                  @update="nb.updateCell(cell.id, { source: $event })"
                  @remove="nb.removeCell(cell.id)"
                  @move="nb.moveCell(cell.id, $event)"
                />
                <NotebookRunCell
                  v-else
                  :cell="cell"
                  :index="index + 1"
                  :target="nb.targetFor(cell)"
                  :target-pending="nb.lookupTarget(cell).state === 'pending'"
                  :state="nb.stateFor(cell.id)"
                  :value="nb.values.value[cell.out] ?? null"
                  :value-options="valueOptionsAbove(index)"
                  :problems="nb.problemsFor(cell.id)"
                  :data-graph-options="dataGraphOptions"
                  :name-problem="(name: string) => nb.outputNameProblem(cell.id, name)"
                  :can-write="canWrite"
                  :backend-options="backendOptions"
                  :default-backend="nb.defaultBackendFor(cell)"
                  :backends-loading="backendsStore.loading.value"
                  @run="nb.run(cell.id)"
                  @run-up-to="runUpTo(cell.id)"
                  @remove="nb.removeCell(cell.id)"
                  @move="nb.moveCell(cell.id, $event)"
                  @rename="rename(cell.id, $event)"
                  @update="nb.updateCell(cell.id, $event)"
                  @save="openSave(cell.out)"
                  @save-as-test="openSaveAsTest(cell)"
                />
              </div>
            </template>

            <EmptyState
              v-else
              title="An empty notebook"
              description="Write prose, import a query, a group or a rule set, and run it. Each run binds its result to a name the cells below can use."
            />

            <!--
              One button per cell kind, each opening the picker on its own tab.
              They are the app's own <Button>, not a local class: a row of
              hand-rolled buttons beside the header's real ones is exactly the
              mismatch the design tokens exist to stop.
            -->
            <div class="add-row">
              <SectionLabel as="span">Add</SectionLabel>
              <Button size="sm" variant="outline" data-testid="notebook-add-markdown" @click="addMarkdown">
                <FileText :size="12" /> Markdown
              </Button>
              <Button size="sm" variant="outline" data-testid="notebook-add-cell" @click="openPicker('query')">
                <Search :size="12" /> Query
              </Button>
              <Button size="sm" variant="outline" data-testid="notebook-add-group" @click="openPicker('group')">
                <Workflow :size="12" /> Query group
              </Button>
              <Button size="sm" variant="outline" data-testid="notebook-add-ruleset" @click="openPicker('ruleset')">
                <Scale :size="12" /> Rule set
              </Button>
              <span class="page-header__spacer"></span>
              <Button
                v-if="nb.notebook.value.cells.length === 0 && queryTargets.length > 0"
                size="sm"
                variant="ghost"
                data-testid="notebook-start-from-library"
                @click="startFromLibrary"
              >
                Start from the library — add {{ queryTargets.length }} query cells
              </Button>
            </div>
          </div>
        </div>

        <!--
          The same split every other work area drags on, with the same floors
          and the same remembered width: a screen that resized differently from
          the query screen beside it is the divergence people notice.
        -->
        <div
          class="vertical-resizer"
          :class="{ hidden: inspectorCollapsed }"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the inspector panel"
          title="Drag to resize · double-click to reset"
          @mousedown="startInspectorResize"
          @dblclick="resetInspectorWidth"
        >
          <div class="resizer-handle"></div>
        </div>

        <!--
          The right-hand panel every other work area keeps its properties in.
          What the notebook has produced is inspector material, beside the
          document rather than in the contents rail with what it says.
        -->
        <div class="right-panel" :class="{ collapsed: inspectorCollapsed }">
        <InspectorPanel
          v-model:active-tab="inspectorTab"
          v-model:collapsed="inspectorCollapsed"
          :tabs="inspectorTabs"
          testid="notebook-inspector"
        >
          <template #details>
            <div class="details-pane">
              <!-- The name lives here, as a query's does, not in the bar above. -->
              <div class="details" data-testid="notebook-details">
                <label class="details__label" for="notebook-title">Name</label>
                <input
                  id="notebook-title"
                  ref="titleInput"
                  class="details__input"
                  type="text"
                  :value="typedTitle ?? nb.notebook.value.title"
                  data-testid="notebook-title"
                  @input="typedTitle = ($event.target as HTMLInputElement).value"
                  @change="commitTypedTitle"
                  @blur="typedTitle = null"
                />
                <span class="details__label">Library</span>
                <span class="details__value">{{ activeLibrary?.name ?? '—' }}</span>
                <span class="details__label">Kept</span>
                <span class="details__value" data-testid="notebook-kept">
                  {{ documents.isSaved.value ? `in the library, v${documents.versionNumber.value ?? 1}` : 'in this browser only (scratch)' }}
                </span>
              </div>
              <RecordFooter
                v-if="documents.isSaved.value"
                noun="notebook"
                :confirm-prompt="deleteConfirmPrompt"
                :can-delete="!deployment.isReadOnly.value"
                :deleting="deleting"
                :reset-key="documents.openKind.value"
                test-id-prefix="notebook"
                @delete="confirmDelete"
              />
            </div>
          </template>
          <template #outline>
            <NotebookRail :entries="outlineEntries" />
          </template>
          <template #values>
            <NotebookValuesPanel :values="boundValues" :stale-names="staleValueNames" />
          </template>
        </InspectorPanel>
        </div>
      </div>
    </main>

    <NotebookInsertMenu
      v-model:open="insertOpen"
      v-model:kind="insertKind"
      :targets="insertTargets"
      @insert="insertTarget"
      @insert-markdown="addMarkdown"
    />

    <SaveAsTestDialog
      v-model:open="testDialogOpen"
      :library-id="libraryId"
      :query-id="testTarget?.queryId ?? null"
      :query-name="testTarget?.name ?? ''"
      :query-type="testTarget?.queryType ?? null"
      :payload="testTarget?.payload ?? null"
      :result="testTarget?.result ?? null"
      :backend-id="defaultBackendId"
    />

    <Dialog v-model:open="promoteOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Promote to a query group</DialogTitle>
          <DialogDescription>
            Writes the run cells as one group the server runs in a single call, pinned to the
            versions they use now. Markdown becomes its description. The notebook is not changed.
          </DialogDescription>
        </DialogHeader>
        <p v-if="!promotePlan" class="promote-note">Checking the cells…</p>
        <p v-else-if="!promotePlan.ok" class="notice notice--error" data-testid="notebook-promote-refusal">
          {{ promotePlan.message }}
        </p>
        <template v-else>
          <label class="field">
            <SectionLabel as="span">Group name</SectionLabel>
            <input v-model="promoteName" class="field__input" type="text" data-testid="notebook-promote-name" />
          </label>
          <ul v-if="promotePlan.notes.length" class="promote-notes" data-testid="notebook-promote-notes">
            <li v-for="note in promotePlan.notes" :key="note">{{ note }}</li>
          </ul>
        </template>
        <DialogFooter>
          <Button size="sm" variant="outline" @click="promoteOpen = false">Cancel</Button>
          <Button
            size="sm"
            :disabled="!promotePlan?.ok || promotion.busy.value || !promoteName.trim()"
            data-testid="notebook-promote-confirm"
            @click="confirmPromote"
          >
            {{ promotion.busy.value ? 'Promoting…' : 'Promote' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="saveOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save @{{ saveName }} to the library</DialogTitle>
          <DialogDescription>
            {{ saveDescription }}
          </DialogDescription>
        </DialogHeader>
        <label class="field">
          <SectionLabel as="span">Name</SectionLabel>
          <input v-model="saveEntityName" class="field__input" type="text" data-testid="notebook-save-name" />
        </label>
        <DialogFooter>
          <Button size="sm" variant="outline" @click="saveOpen = false">Cancel</Button>
          <Button size="sm" :disabled="saving || !saveEntityName.trim()" data-testid="notebook-save-confirm" @click="confirmSave">
            {{ saving ? 'Saving…' : 'Save' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
// @ts-ignore - Nuxt auto-import
import { useRoute, useRouter } from '#imports';
import { Download, FileText, GripVertical, PanelLeft, Scale, Search, Upload, Workflow } from '@lucide/vue';
import { defineArgsElement } from '@sparql-query-lib/runtime/args-element';
import AppNavRail from '../components/AppNavRail.vue';
import EntityListSidebar, { type SidebarEntity, type SidebarSelection } from '../components/EntityListSidebar.vue';
import LoadingRows from '../components/shared/LoadingRows.vue';
import SaveAsTestDialog from '../components/notebook/SaveAsTestDialog.vue';
import NotebookRail from '../components/notebook/NotebookRail.vue';
import NotebookValuesPanel from '../components/notebook/NotebookValuesPanel.vue';
import InspectorPanel from '../components/shared/InspectorPanel.vue';
import SaveBar from '../components/shared/SaveBar.vue';
import RecordFooter from '../components/shared/RecordFooter.vue';
import { useDeploymentMode } from '../composables/useDeploymentMode';
import RunBar from '../components/shared/RunBar.vue';
import NotebookMarkdownCell from '../components/notebook/NotebookMarkdownCell.vue';
import NotebookRunCell from '../components/notebook/NotebookRunCell.vue';
import NotebookInsertMenu from '../components/notebook/NotebookInsertMenu.vue';
import EmptyState from '../components/shared/EmptyState.vue';
import SectionLabel from '../components/shared/SectionLabel.vue';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { useFeatureFlags } from '../composables/useFeatureFlags';
import { useActiveLibrary } from '../composables/useActiveLibrary';
import { useLibrarySwitchLanding } from '../composables/useLibrarySwitchLanding';
import { EPHEMERAL_BACKEND_ID } from '@sparql-query-lib/types';
import { useBackendsStore } from '../composables/useBackendsStore';
import { useLibrariesStore } from '../composables/useLibrariesStore';
import { useDataGraphsStore } from '../composables/useDataGraphsStore';
import { useNotebook, type CellRunState, type NotebookTarget, type OutlineStatus } from '../composables/useNotebook';
import { useNotebookDocuments } from '../composables/useNotebookDocuments';
import { useNotebookPromotion } from '../composables/useNotebookPromotion';
import type { PromotionPlan } from '../lib/notebookPromote';
import { sectionPath } from '../lib/sectionRoutes';
import { usePanelResize } from '../composables/usePanelResize';
import { useCallableDrafts } from '../composables/useCallableDrafts';
import { downloadTextFile } from '../lib/downloadFile';
import { markdownTitle } from '../lib/markdown';
import {
  emptyNotebook,
  titleFromHeading,
  UNTITLED_NOTEBOOK,
  markdownCell,
  mintCellId,
  parseNotebookJson,
  serializeNotebook,
  isRunCell,
  isValidValueName,
  NOTEBOOK_FILE_EXTENSION,
  type NotebookCell,
  type RunCell,
} from '../lib/notebookFormat';
import { describeValue, type NotebookValue } from '../lib/notebookValues';
import { usePageTools, useScreenReport } from '../composables/usePageTools';
import { PageToolError, type PageTool } from '../lib/webmcp/pageTools';
import { MAX_ROWS, boundedText } from '../lib/webmcp/results';
import { NO_INPUT } from '../lib/webmcp/schema';
import { isScreenSection, SCREEN_SECTION_PATHS, type RailSection } from '../lib/railSections';

/**
 * The notebook screen: a document you write, not a library you render.
 *
 * It replaced `/library`, which rendered every query the library holds. That
 * screen answered "what is in here"; this one answers "here is how you use
 * it" — prose, a handful of cells in the order that makes sense, and each run
 * bound to a name the cells below can read.
 *
 * Everything runs through the REST API, so a cell can be a rule set or a group
 * with any edge type — the things the export bundle cannot carry and does not
 * need to. See `docs/proposals/notebook-cells.md`.
 */

const route = useRoute();
const router = useRouter();
const librariesStore = useLibrariesStore();
const backendsStore = useBackendsStore();

const requestedLibraryId = (route.query.library as string) || null;
/** Read now: settling the library rewrites the address before the notebook is opened. */
const requestedNotebookId = (route.query.notebook as string) || null;
const { activeLibraryId: libraryId, activeLibrary, setActiveLibrary } = useActiveLibrary();

const { isEnabled } = useFeatureFlags();
const defaultBackendId = computed(() => activeLibrary.value?.defaultBackend ?? null);
const nb = useNotebook(libraryId, defaultBackendId);

/**
 * The stores a cell may run against.
 *
 * The ephemeral in-memory store leads, as it does on the query screen: it is
 * the one that needs no configuration, and a notebook demonstrating something
 * often wants exactly that.
 */
const backendOptions = computed(() => {
  const options = new Map<string, string>([[EPHEMERAL_BACKEND_ID, 'Ephemeral Oxigraph (in-memory)']]);
  for (const backend of backendsStore.backends.value) options.set(backend.id, backend.name);
  return [...options].map(([value, label]) => ({ value, label }));
});
/** False until the first notebook to show has been chosen and opened. */
const landed = ref(false);

const documents = useNotebookDocuments(libraryId, {
  current: () => nb.notebook.value,
  show: (notebook) => nb.setNotebook(notebook),
});
const draftsStore = useCallableDrafts(libraryId);

const insertOpen = ref(false);
const insertKind = ref<NotebookTarget['kind']>('query');
const saveOpen = ref(false);
const saveName = ref('');
const saveEntityName = ref('');
const saving = ref(false);
const running = ref(false);
const notice = ref<string | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const testDialogOpen = ref(false);
const testTarget = ref<{
  queryId: string;
  name: string;
  queryType: string | null;
  payload: unknown;
  result: unknown;
} | null>(null);

/*
 * No per-library permission model yet, so "can write" is the flag that decides
 * whether tests exist at all — the reading the screen this replaced used.
 */
const canWrite = computed(() => isEnabled('tests'));

const deployment = useDeploymentMode();

const inspectorTab = ref('outline');

const pageRow = ref<HTMLElement | null>(null);
const {
  panelWidthPercent: documentWidth,
  startResize: startInspectorResize,
  isResizing: isResizingInspector,
  collapsed: inspectorCollapsed,
  resetWidth: resetInspectorWidth,
} = usePanelResize({
  containerRef: pageRow,
  storageKey: 'notebook',
  collapsible: true,
  initialWidthPercent: 68,
});
/*
 * Two tabs rather than two rails. The outline had a column of its own at
 * first, which put four panels either side of the document and left the
 * reading column narrower than the query in it — and "where am I" and "what
 * have I made" are both questions about the document beside you.
 */
const inspectorTabs = computed(() => [
  { id: 'details', label: 'Details' },
  { id: 'outline', label: 'Outline', count: nb.notebook.value.cells.length },
  { id: 'values', label: 'Values', count: boundValues.value.length },
]);

const backendLabel = computed(
  () => backendsStore.backends.value.find((backend) => backend.id === defaultBackendId.value)?.name ?? null,
);

const insertTargets = computed(() => [...nb.targets.value.values()]);
const queryTargets = computed(() => insertTargets.value.filter((target) => target.kind === 'query'));

const hasRunCells = computed(() => nb.notebook.value.cells.some(isRunCell));

const boundValues = computed(() =>
  nb.notebook.value.cells
    .filter(isRunCell)
    .map((cell) => nb.values.value[cell.out])
    .filter((value): value is NonNullable<typeof value> => Boolean(value)),
);

/** A value is stale when the cell that bound it is. One fact, shown in two places. */
const staleValueNames = computed(() =>
  nb.notebook.value.cells
    .filter(isRunCell)
    .filter((cell) => nb.stateFor(cell.id).stale)
    .map((cell) => cell.out),
);

const dataGraphsStore = useDataGraphsStore();

/** The library's saved data graphs, which a rule set can take as its base graph. */
const dataGraphOptions = computed(() =>
  dataGraphsStore.dataGraphs.value
    .filter((graph) => graph.isPartOf.includes(libraryId.value ?? ''))
    .map((graph) => ({ id: graph.id, name: graph.name })),
);

/** One word for how a cell's last run went, for the outline. Null when it has not run. */
function outlineStatus(state: CellRunState): OutlineStatus | null {
  if (state.status === 'running') return 'running';
  if (state.status === 'error') return 'failed';
  if (state.status === 'skipped') return 'skipped';
  if (state.status === 'ok') return state.warning ? 'incomplete' : state.stale ? 'stale' : 'ran';
  return null;
}

const outlineEntries = computed(() =>
  nb.notebook.value.cells.map((cell, index) => {
    if (cell.kind === 'markdown') {
      return { id: cell.id, index: index + 1, label: markdownTitle(cell.source), badge: null, prose: true, status: null };
    }
    const target = nb.targetFor(cell);
    return {
      id: cell.id,
      index: index + 1,
      label: target?.name ?? cell.label ?? 'Missing',
      badge: target?.kind === 'ruleset' ? 'RUL' : target?.kind === 'group' ? 'GRP' : 'QRY',
      prose: false,
      status: outlineStatus(nb.stateFor(cell.id)),
    };
  }),
);

/** What a cell will bind once it runs, from what it points at. */
const VALUE_TYPE_BY_RESULT = {
  BINDINGS: 'rows',
  BOOLEAN: 'boolean',
  GRAPH: 'graph',
  UPDATE: 'graph',
} as const;

/**
 * The values a cell may read: the names bound *above* it.
 *
 * Scope is what keeps the notebook a sequence rather than a graph, and offering
 * a name from below would invite a reference the document itself refuses
 * (`validateNotebook`).
 *
 * Names are listed from the cells rather than from what has run, so a whole
 * chain can be wired before anything is run and then driven with Run all. A
 * name with no value yet says so instead of disappearing — a wiring that
 * vanished when its upstream had not run would read as one the notebook had
 * forgotten.
 */
function valueOptionsAbove(index: number) {
  return nb.notebook.value.cells
    .slice(0, index)
    .filter(isRunCell)
    .map((cell) => {
      const value = nb.values.value[cell.out];
      if (value) {
        return {
          name: cell.out, type: value.type, summary: describeValue(value),
          columns: value.type === 'rows' ? value.columns : [],
        };
      }
      const target = nb.targetFor(cell);
      return {
        name: cell.out,
        type: VALUE_TYPE_BY_RESULT[target?.resultKind ?? 'BINDINGS'],
        summary: 'not run yet',
        // Before a run, the columns the library records for the query: enough
        // to show and choose the pairing without running anything first.
        columns: target?.outputs ?? [],
      };
    });
}

/** The records themselves, for the sidebar, which lists drafts rather than documents. */
const scratchRecords = computed(() => draftsStore.scratchFor('notebook'));

const sidebarSelection = computed<SidebarSelection>(() => {
  const id = documents.openId.value;
  if (!id) return { kind: 'none', id: null };
  return documents.openKind.value === 'saved' ? { kind: 'saved', id } : { kind: 'scratch', id };
});

/** The open notebook goes in the address, so a saved one can be linked to. */
function syncAddress() {
  const query: Record<string, string> = {};
  if (libraryId.value) query.library = libraryId.value;
  if (documents.isSaved.value && documents.openId.value) query.notebook = documents.openId.value;
  router.replace({ path: '/notebook', query });
}

/** A new notebook opens its Details with the name selected, so naming it is the first keystroke. */
async function createDocument() {
  const created = documents.create();
  nb.setNotebook(created.notebook);
  syncAddress();
  await showDetails(true);
}

const titleInput = ref<HTMLInputElement | null>(null);
/**
 * The name while it is typed, before Enter or leaving the box commits it. The
 * autosave re-renders this page 500 ms after an edit, and a render writes the
 * bound value back into the box.
 */
const typedTitle = ref<string | null>(null);

/** Open the Details tab; with `focusName`, put the cursor in the name with it selected. */
async function showDetails(focusName = false) {
  inspectorTab.value = 'details';
  inspectorCollapsed.value = false;
  if (!focusName) return;
  await nextTick();
  titleInput.value?.focus();
  titleInput.value?.select();
}

/*
 * A notebook nobody named takes the first heading it is given, so the list
 * does not fill with rows that all read "Untitled notebook".
 */
/*
 * It follows the heading while it is typed, and stops the moment someone
 * types a title of their own.
 */
let titleFromHeadingLast: string | null = null;
watch(
  () => nb.notebook.value,
  (notebook) => {
    if (notebook.title !== UNTITLED_NOTEBOOK && notebook.title !== titleFromHeadingLast) return;
    const heading = titleFromHeading(notebook);
    if (!heading || heading === notebook.title) return;
    titleFromHeadingLast = heading;
    setTitle(heading);
  },
);

function openDocument(id: string) {
  documents.open(id);
  syncAddress();
}

async function openSavedDocument(id: string) {
  notice.value = null;
  try {
    await documents.openSaved(id);
    syncAddress();
  } catch (cause) {
    notice.value = `That notebook could not be opened: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
}

/*
 * A library switch opens the new library's first saved notebook, in the order
 * the list draws it. With none, the screen shows the empty notebook and its
 * Add buttons. The library watchers in `useNotebook` and `useNotebookDocuments`
 * close the open document and reset the editor; this only picks what opens.
 */
const notebookSidebar = ref<{ savedRowsInOrder: SidebarEntity[] } | null>(null);

useLibrarySwitchLanding<SidebarEntity>({
  close: () => { notice.value = null; },
  rows: async () => {
    // After the library watchers, so their close does not land after the open.
    await nextTick();
    await documents.loadSaved();
    await nextTick();
    return notebookSidebar.value?.savedRowsInOrder ?? documents.saved.value;
  },
  open: (row) => openSavedDocument(row.id),
});

const canSaveDocument = computed(() => {
  if (documents.saving.value || !libraryId.value) return false;
  if (documents.isSaved.value) return documents.editCount.value > 0;
  return nb.notebook.value.cells.length > 0;
});

const deleting = ref(false);

const deleteConfirmPrompt = computed(() => {
  const count = documents.versionNumber.value ?? 1;
  return count === 1
    ? 'Delete this notebook and its one version?'
    : `Delete this notebook and all ${count} versions?`;
});

async function confirmDelete() {
  notice.value = null;
  deleting.value = true;
  try {
    await documents.deleteSaved();
    nb.setNotebook(emptyNotebook(libraryId.value));
    syncAddress();
  } catch (cause) {
    notice.value = `The notebook was not deleted: ${cause instanceof Error ? cause.message : String(cause)}`;
  } finally {
    deleting.value = false;
  }
}

async function saveDocument() {
  notice.value = null;
  // A notebook that was never written down is minted now, so Save has one.
  ensureDocument();
  try {
    await documents.save();
    syncAddress();
  } catch (cause) {
    notice.value = `The notebook was not saved: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
}

/*
 * Autosave into this browser: the scratch record, or the draft on top of the
 * saved version. Deep, because a cell's arguments change inside the document
 * rather than replacing it.
 */
watch(
  () => nb.notebook.value,
  (notebook) => documents.touch(notebook),
  { deep: true },
);

function openPicker(kind: NotebookTarget['kind']) {
  insertKind.value = kind;
  insertOpen.value = true;
}

function commitTypedTitle(event: Event) {
  typedTitle.value = null;
  setTitle((event.target as HTMLInputElement).value);
}

function setTitle(title: string) {
  ensureDocument();
  nb.notebook.value = { ...nb.notebook.value, title: title.trim() || 'Untitled notebook' };
}

/** Every insertion writes into a document; one is minted if none is open. */
function ensureDocument() {
  if (!documents.openId.value) documents.create(nb.notebook.value);
}

function addMarkdown() {
  ensureDocument();
  nb.addCell(markdownCell(''));
}

function cellForTarget(target: NotebookTarget): RunCell {
  const common = { id: mintCellId(), out: nb.mintValueName(), label: target.name };
  if (target.kind === 'ruleset') return { ...common, kind: 'ruleset', ruleSet: target.id };
  if (target.kind === 'group') return { ...common, kind: 'group', group: target.id };
  return { ...common, kind: 'query', query: target.id };
}

function insertTarget(target: NotebookTarget) {
  ensureDocument();
  nb.addCell(cellForTarget(target) as NotebookCell);
}

/**
 * The old library page, as a starting draft.
 *
 * One cell per query is what that screen shows unconditionally; here it is an
 * opening move someone cuts down to the five that matter and writes prose
 * around. That is the whole difference between rendered and authored.
 */
function startFromLibrary() {
  for (const target of queryTargets.value) insertTarget(target);
}

/** The cell checks the name as it is typed and says why; this only applies it. */
function rename(cellId: string, name: string) {
  nb.renameOutput(cellId, name);
}

/* Page tools for an agent (`docs/design/webmcp.md`). */
function cellSelector(cell: NotebookCell) {
  return cell.kind === 'markdown' ? `[data-testid="notebook-md-${cell.id}"]` : `[data-testid="notebook-cell-${cell.id}"]`;
}

function findCell(id: unknown): NotebookCell {
  const cell = nb.notebook.value.cells.find((entry) => entry.id === id);
  if (!cell) throw new PageToolError('No cell has that id; read the cells with notebook.get');
  return cell;
}

function summarizeValue(value: NotebookValue | undefined) {
  if (!value) return null;
  if (value.type === 'rows') {
    return {
      type: 'rows',
      columns: value.columns,
      total: value.bindings.length,
      rows: value.bindings.slice(0, MAX_ROWS),
      truncated: value.bindings.length > MAX_ROWS,
    };
  }
  if (value.type === 'graph') return { type: 'graph', format: value.format, triples: value.tripleCount, ...boundedText(value.content) };
  return { type: 'boolean', answer: value.answer };
}

function summarizeCell(cell: NotebookCell) {
  if (cell.kind === 'markdown') return { id: cell.id, kind: 'markdown', source: cell.source };
  const state = nb.stateFor(cell.id);
  return {
    id: cell.id,
    kind: cell.kind,
    target: cell.kind === 'query' ? cell.query : cell.kind === 'group' ? cell.group : cell.ruleSet,
    label: cell.label ?? null,
    out: cell.out,
    status: state.status,
    error: state.error,
    warning: state.warning ?? null,
    stale: state.stale,
  };
}

function notebookReport() {
  return {
    title: nb.notebook.value.title,
    saved: documents.isSaved.value,
    version: documents.versionNumber.value ?? null,
    cells: nb.notebook.value.cells.map(summarizeCell),
    values: Object.keys(nb.values.value),
    lastError: notice.value,
  };
}

const CELL_ID = { type: 'string', minLength: 1 } as const;

const notebookTools: PageTool[] = [
  {
    name: 'notebook.get',
    title: 'Read notebook',
    description: 'Read the open notebook: its title, its cells in order with their run state, and the names of the values the runs bound.',
    inputSchema: NO_INPUT,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: () => notebookReport(),
  },
  {
    name: 'notebook.addCell',
    title: 'Add cell',
    description: 'Add a markdown cell (pass source), or a cell that runs a saved query, query group or rule set (pass kind and id from library.search). Adds after the cell named by after, or at the end.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['markdown', 'query', 'group', 'ruleset'] },
        id: { type: 'string', minLength: 1 },
        source: { type: 'string' },
        after: CELL_ID,
      },
      required: ['kind'],
      additionalProperties: false,
    },
    target: () => '[data-testid="notebook-add-cell"]',
    execute: (input) => {
      const after = typeof input.after === 'string' ? findCell(input.after).id : null;
      let cell: NotebookCell;
      if (input.kind === 'markdown') {
        cell = markdownCell(typeof input.source === 'string' ? input.source : '');
      } else {
        if (typeof input.id !== 'string') throw new PageToolError(`Pass the id of the ${String(input.kind)} to run`);
        const target = nb.targets.value.get(input.id);
        if (!target || target.kind !== input.kind) throw new PageToolError(`No ${String(input.kind)} in this library has that id`);
        cell = cellForTarget(target) as NotebookCell;
      }
      ensureDocument();
      nb.addCell(cell, after);
      return { ok: true, cell: summarizeCell(cell) };
    },
  },
  {
    name: 'notebook.setMarkdown',
    title: 'Edit cell',
    description: 'Replace the source of a markdown cell.',
    inputSchema: {
      type: 'object',
      properties: { cell: CELL_ID, source: { type: 'string' } },
      required: ['cell', 'source'],
      additionalProperties: false,
    },
    target: (input) => `[data-testid="notebook-md-${String(input.cell)}"]`,
    execute: (input) => {
      const cell = findCell(input.cell);
      if (cell.kind !== 'markdown') throw new PageToolError('That cell runs a record; only a markdown cell has a source');
      nb.updateCell(cell.id, { source: String(input.source) });
      return { ok: true };
    },
  },
  {
    name: 'notebook.renameValue',
    title: 'Rename value',
    description: 'Rename the value a run cell binds. References in later cells follow the new name.',
    inputSchema: {
      type: 'object',
      properties: { cell: CELL_ID, name: { type: 'string', minLength: 1 } },
      required: ['cell', 'name'],
      additionalProperties: false,
    },
    target: (input) => `[data-testid="notebook-cell-${String(input.cell)}"]`,
    execute: (input) => {
      const cell = findCell(input.cell);
      if (cell.kind === 'markdown') throw new PageToolError('A markdown cell binds no value');
      const name = String(input.name);
      if (!isValidValueName(name)) throw new PageToolError('Use letters, digits and underscores, starting with a letter');
      if (nb.notebook.value.cells.some((entry) => entry.id !== cell.id && isRunCell(entry) && entry.out === name)) {
        throw new PageToolError('Another cell binds that name');
      }
      rename(cell.id, name);
      return { ok: true, out: name };
    },
  },
  {
    name: 'notebook.removeCell',
    title: 'Remove cell',
    description: 'Remove a cell, and the value it bound.',
    inputSchema: { type: 'object', properties: { cell: CELL_ID }, required: ['cell'], additionalProperties: false },
    annotations: { consequentialHint: true },
    target: (input) => {
      const cell = nb.notebook.value.cells.find((entry) => entry.id === input.cell);
      return cell ? cellSelector(cell) : null;
    },
    execute: (input) => {
      nb.removeCell(findCell(input.cell).id);
      return { ok: true };
    },
  },
  {
    name: 'notebook.run',
    title: 'Run cell',
    description: `Run one cell with the values above it. Returns its state and at most ${MAX_ROWS} rows of the value it bound; the person sees the full result.`,
    inputSchema: { type: 'object', properties: { cell: CELL_ID }, required: ['cell'], additionalProperties: false },
    annotations: { untrustedContentHint: true },
    target: (input) => `[data-testid="notebook-cell-${String(input.cell)}"]`,
    execute: async (input) => {
      const cell = findCell(input.cell);
      if (!isRunCell(cell)) throw new PageToolError('A markdown cell does not run');
      await nb.run(cell.id);
      return { cell: summarizeCell(cell), value: summarizeValue(nb.values.value[cell.out]) };
    },
  },
  {
    name: 'notebook.runAll',
    title: 'Run all',
    description: 'Run every cell in order. Stops at the first cell that fails. Returns the state of each cell.',
    inputSchema: NO_INPUT,
    annotations: { untrustedContentHint: true },
    target: () => '[data-testid="run-bar-run"]',
    execute: async () => {
      await runAll();
      return notebookReport();
    },
  },
  {
    name: 'notebook.setTitle',
    title: 'Rename notebook',
    description: 'Set the title of the open notebook.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', minLength: 1 } },
      required: ['title'],
      additionalProperties: false,
    },
    target: () => '[data-testid="notebook-title"]',
    execute: (input) => {
      setTitle(String(input.title));
      return { ok: true, title: nb.notebook.value.title };
    },
  },
  {
    name: 'notebook.save',
    title: 'Save notebook',
    description: 'Save the open notebook as a new version in the active library.',
    inputSchema: NO_INPUT,
    annotations: { consequentialHint: true },
    target: () => '[data-testid="save"]',
    execute: async () => {
      if (!canSaveDocument.value) throw new PageToolError('There is nothing to save: the notebook has no cells or no unsaved change');
      await saveDocument();
      if (notice.value) throw new PageToolError(notice.value);
      return { ok: true, version: documents.versionNumber.value ?? null };
    },
  },
];

usePageTools(notebookTools);
useScreenReport(() => ({
  kind: 'notebook',
  id: documents.openId.value ?? null,
  name: nb.notebook.value.title,
  state: documents.isSaved.value ? (documents.editCount.value > 0 ? 'draft' : 'saved') : 'scratch',
  version: documents.versionNumber.value ?? null,
  lastError: notice.value,
  cells: nb.notebook.value.cells.length,
}));

/** The notebook list, as a drawer on a phone. Choosing a notebook closes it. */
const phoneListOpen = ref(false);
watch(() => documents.openId.value, () => { phoneListOpen.value = false; });

/* Reordering by drag, and by keyboard for anyone not using a pointer. */
const draggingId = ref<string | null>(null);
const dropIndex = ref<number | null>(null);
/*
 * A cell dropped on one above it lands before that cell; dropped on one below,
 * after it. The line drawn on the target says which.
 */
const draggingIndex = computed(() =>
  draggingId.value ? nb.notebook.value.cells.findIndex((cell) => cell.id === draggingId.value) : null,
);

function onDragStart(event: DragEvent, cellId: string) {
  draggingId.value = cellId;
  event.dataTransfer?.setData('text/plain', cellId);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  const slot = document.getElementById(`cell-${cellId}`);
  if (slot) event.dataTransfer?.setDragImage(slot, 16, 16);
}

function onDragOver(event: DragEvent, index: number) {
  if (!draggingId.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  dropIndex.value = index;
}

function onDrop(event: DragEvent, index: number) {
  const cellId = draggingId.value;
  if (!cellId) return;
  event.preventDefault();
  nb.moveCellTo(cellId, index);
  onDragEnd();
}

function onDragEnd() {
  draggingId.value = null;
  dropIndex.value = null;
}

async function moveAndFocus(cellId: string, delta: -1 | 1) {
  nb.moveCell(cellId, delta);
  await nextTick();
  document.querySelector<HTMLElement>(`[data-testid="notebook-drag-${cellId}"]`)?.focus();
}

function onMoveKey(event: KeyboardEvent, cellId: string, delta: -1 | 1) {
  // The text editor has its own Alt+arrow (move line); leave it there.
  if ((event.target as HTMLElement | null)?.closest('.cm-editor')) return;
  event.preventDefault();
  void moveAndFocus(cellId, delta);
}

async function runUpTo(cellId: string) {
  running.value = true;
  try {
    await nb.runUpTo(cellId);
  } finally {
    running.value = false;
  }
}

async function runAll() {
  running.value = true;
  try {
    await nb.runAll();
  } finally {
    running.value = false;
  }
}

/**
 * Hold a query, its arguments and a result, and you are holding a test case.
 *
 * The call it names is the one that *ran* (`lastRun`), not the one the form
 * currently describes: a slot fed from a value was filled with rows the cell no
 * longer shows.
 */
function openSaveAsTest(cell: RunCell) {
  const target = nb.targetFor(cell);
  const ran = nb.lastRun.value[cell.id];
  if (!target || !ran) return;
  testTarget.value = {
    queryId: target.id,
    name: target.name,
    queryType: target.resultKind === 'BINDINGS' ? 'SELECT' : target.resultKind === 'BOOLEAN' ? 'ASK' : 'CONSTRUCT',
    payload: ran.payload,
    result: ran.result,
  };
  testDialogOpen.value = true;
}

function exportDocument() {
  const name = nb.notebook.value.title.replace(/[^a-zA-Z0-9-_]+/g, '-').toLowerCase();
  downloadTextFile(serializeNotebook(nb.notebook.value), `${name}${NOTEBOOK_FILE_EXTENSION}`, 'application/json');
}

async function importDocument(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  notice.value = null;
  try {
    const parsed = parseNotebookJson(await file.text());
    if (parsed.library && parsed.library !== libraryId.value) {
      // The document travels; the entities it names do not. Switching to the
      // library it came from is the only reading of that file that can run.
      // Switched first: a switch closes whatever is open.
      setActiveLibrary(parsed.library);
      await nextTick();
    }
    // An imported file becomes a scratch document of its own rather than
    // overwriting whichever one happened to be open.
    documents.create(parsed);
    nb.setNotebook(parsed);
    syncAddress();
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    input.value = '';
  }
}

const saveDescription = computed(() => {
  const value = nb.values.value[saveName.value];
  if (!value) return '';
  return value.type === 'graph'
    ? `${describeValue(value)} — saved as a data graph version in this library.`
    : `${describeValue(value)} — saved as a tuple set version in this library.`;
});

function openSave(name: string) {
  saveName.value = name;
  saveEntityName.value = name;
  saveOpen.value = true;
}

async function confirmSave() {
  saving.value = true;
  notice.value = null;
  try {
    await nb.saveValue(saveName.value, saveEntityName.value.trim());
    saveOpen.value = false;
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    saving.value = false;
  }
}

const promotion = useNotebookPromotion(nb);
const promoteOpen = ref(false);
const promotePlan = ref<PromotionPlan | null>(null);
const promoteName = ref('');
const promotedGroup = ref<{ name: string; path: string } | null>(null);

async function openPromote() {
  promotePlan.value = null;
  promotedGroup.value = null;
  promoteName.value = nb.notebook.value.title;
  promoteOpen.value = true;
  try {
    promotePlan.value = await promotion.plan(nb.notebook.value);
  } catch (cause) {
    promotePlan.value = { ok: false, cellId: null, message: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function confirmPromote() {
  const planned = promotePlan.value;
  if (!planned?.ok) return;
  notice.value = null;
  const name = promoteName.value.trim();
  try {
    const { id } = await promotion.promote(nb.notebook.value, planned, name);
    promotedGroup.value = { name, path: sectionPath({ section: 'queryGroups', id }) };
    promoteOpen.value = false;
  } catch (cause) {
    promoteOpen.value = false;
    notice.value = cause instanceof Error ? cause.message : String(cause);
  }
}

/** The mark at the head of the rail: back to the splash. */
function goHome() {
  router.push({ path: '/' });
}

function handleRailSelect(section: RailSection) {
  if (section === 'notebooks') return;
  if (isScreenSection(section)) {
    router.push({
      path: SCREEN_SECTION_PATHS[section],
      query: libraryId.value ? { library: libraryId.value } : {},
    });
    return;
  }
  router.push({ path: `/${section}` });
}

// Shared with the library page and the exported page: one argument builder.
defineArgsElement();

onMounted(async () => {
  // Offered as a rule set's base graph; a list that fails to load only hides them.
  void dataGraphsStore.loadDataGraphs().catch(() => undefined);
  await Promise.all([librariesStore.loadLibraries(), backendsStore.loadBackends()]);
  if (requestedLibraryId && requestedLibraryId !== libraryId.value) setActiveLibrary(requestedLibraryId);
  /*
   * After the selection settles, not before: the library watcher clears a
   * notebook written against another library, and restoring ahead of it means
   * restoring into a document that watcher is about to replace.
   */
  await nextTick();
  try {
    await documents.loadSaved();
    /*
     * A linked notebook first. Otherwise land on the scratch notebook last
     * written, or the first saved one, rather than on an empty one somebody
     * then has to find their work from.
     */
    const requested = requestedNotebookId;
    const scratch = documents.documents.value[0];
    const firstSaved = documents.saved.value[0];
    if (requested) await openSavedDocument(requested);
    else if (scratch) openDocument(scratch.id);
    else if (firstSaved) await openSavedDocument(firstSaved.id);
  } finally {
    // Until here the document is the empty one the composable starts with.
    landed.value = true;
  }
  await nb.load();
});

watch(libraryId, () => {
  syncAddress();
  void nb.load();
});
</script>

<style scoped>
.notebook-layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--surface);
}

.list-pane { display: contents; }

.phone-only,
.list-scrim { display: none; }

/*
 * A phone: the list becomes a drawer, the document takes the full width, and
 * the inspector (outline and values) sits below it rather than beside it.
 */
@media (max-width: 720px) {
  .phone-only { display: inline-flex; }

  .list-pane {
    display: none;
  }

  .list-pane--open {
    display: flex;
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 30;
    width: min(85vw, 320px);
    background: var(--surface);
    box-shadow: var(--shadow-lg);
  }

  .list-pane--open > * { flex: 1; width: 100%; }

  .list-scrim {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 29;
    background: var(--overlay, rgb(0 0 0 / 30%));
  }

  .page-actions { flex-wrap: wrap; }

  .page-row { flex-direction: column; overflow-y: auto; }

  .page-body {
    width: 100% !important;
    overflow-y: visible;
    padding: var(--space-4) var(--space-3) var(--space-6);
  }

  .vertical-resizer { display: none; }

  .right-panel {
    width: 100%;
    flex: none;
    max-height: 50vh;
    border-top: 1px solid var(--border-default);
  }
}

.page {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.page-header {
  display: flex;
  align-items: center;
  background: var(--surface-subtle);
}

.page-save-bar {
  flex: 1 1 auto;
  min-width: 0;
}

.page-run-bar {
  flex-shrink: 0;
}

.page-actions {
  display: flex;
  gap: var(--space-2);
  margin-left: auto;
}

/* The details scroll; the footer stays at the foot of the panel. */
.details-pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.details {
  flex: 1;
  align-content: start;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: max-content 1fr;
  align-items: center;
  gap: var(--space-3) var(--space-4);
  padding: var(--space-4);
}

.details__label {
  font-size: var(--text-body);
  color: var(--ink-muted);
}

.details__value {
  font-size: var(--text-body);
  color: var(--ink-secondary);
}

.details__input {
  height: var(--control-h);
  box-sizing: border-box;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-size: var(--text-body);
}

.details__input:focus-visible {
  border-color: var(--action);
  outline: none;
}

.page-header__spacer {
  flex-grow: 1;
}


.chip {
  height: var(--control-h-sm);
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  font-size: var(--text-micro);
  color: var(--ink-secondary);
  white-space: nowrap;
  flex-shrink: 0;
}

.page-strip {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  height: var(--control-h);
  padding: 0 var(--space-5);
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

.page-row {
  flex: 1;
  min-height: 0;
  display: flex;
}

.page-body {
  min-width: 0;
  overflow-y: auto;
  padding: var(--space-7) var(--space-7) var(--space-8);
  transition: width 0.3s ease;
}

.page-row.resizing .page-body,
.page-row.resizing .right-panel {
  transition: none;
}

.right-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 48px;
  background: var(--surface);
  overflow: hidden;
  transition: flex 0.3s ease, min-width 0.3s ease;
}

.right-panel.collapsed {
  flex: 0 0 48px;
  max-width: 48px;
}

.vertical-resizer {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 8px;
  background: var(--surface-raised);
  cursor: col-resize;
  transition: opacity 0.3s ease, width 0.3s ease;
}

.vertical-resizer.hidden {
  width: 0;
  opacity: 0;
  pointer-events: none;
}

.vertical-resizer:hover {
  background: var(--action);
}

.vertical-resizer .resizer-handle {
  width: 2px;
  height: 40px;
  border-radius: var(--radius-sm);
  background: var(--border-hover);
  pointer-events: none;
}

.vertical-resizer:hover .resizer-handle {
  background: var(--surface);
}

/*
 * Centred, at the measure the screen this replaced settled on: 60rem is the
 * widest a cell wants, and a document pinned to the left of a 1600px monitor
 * reads as a column that lost an argument with the window.
 */
.measure {
  max-width: 60rem;
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.slot {
  position: relative;
  scroll-margin-top: var(--space-7);
}

.slot__handle {
  position: absolute;
  top: var(--space-1);
  left: 0;
  display: inline-flex;
  padding: var(--space-1);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  cursor: grab;
  opacity: 0;
  transition: opacity var(--duration-fast);
}

.slot:hover .slot__handle,
.slot__handle:focus-visible {
  opacity: 1;
}

.slot__handle:focus-visible { outline: 2px solid var(--action); }

.slot--dragging { opacity: 0.5; }

.slot--drop-above { box-shadow: 0 -2px 0 var(--action); }

.slot--drop-below { box-shadow: 0 2px 0 var(--action); }

.add-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-panel);
}



.notice {
  margin: 0;
  padding: var(--space-3) var(--space-5);
  font-size: var(--text-body);
}

.notice--error {
  background: var(--danger-surface);
  color: var(--danger-ink);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}


.field__input {
  height: var(--control-h);
  box-sizing: border-box;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-size: var(--text-body);
}

.promote-note {
  margin: 0;
  color: var(--ink-muted);
  font-size: var(--text-body);
}

.promote-notes {
  margin: 0;
  padding-left: var(--space-5);
  color: var(--ink-muted);
  font-size: var(--text-body);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
