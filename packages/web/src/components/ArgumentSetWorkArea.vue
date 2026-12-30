<template>
  <div ref="workAreaRef" class="argument-set-work-area">
    <div
      class="left-panel"
      :class="{ resizing: isResizingVertical }"
      :style="{ width: rightPanelCollapsed ? 'calc(100% - 48px)' : leftPanelWidth + '%' }"
    >
      <SaveBar
        :title="setName"
        noun="argument set"
        :is-scratch="isScratch"
        :pin-id="setId || null"
        :current-version-number="currentVersionNumber"
        :edit-count="editCount"
        :draft-not-kept="draftNotKept"
        :saving="isSaving"
        :can-save="canSave"
        :needs-name="!setName.trim()"
        :show-format="false"
        :show-diff="false"
        :show-edit="false"
        :show-more="false"
        @save="save"
        @needs-name="promptForNameInDetails"
        @discard="discardDraft"
      />

      <!--
        The parameters this set fills, in the order a run reads them: the tables
        that go into VALUES clauses, then the numbers. Composed here rather than detected, because a
        set on this screen has no callable to detect a signature from — which is
        the whole point of it having a screen.
      -->
      <div class="body">
        <section class="group">
          <SectionLabel as="h3" size="md">Tables</SectionLabel>
          <p class="group-hint">
            One per VALUES clause. A table is matched to a clause by the
            variables it binds, not by the order they were written in, so the
            names here are what has to line up.
          </p>

          <TupleBindingEditor
            v-for="(binding, index) in tupleBindings"
            :key="binding.tupleSignature || index"
            :variables="binding.variables"
            :model-value="binding"
            :library-id="setLibraryId || activeLibraryId"
            :copied-from="setId"
            renamable
            removable
            @update:model-value="updateBinding(index, $event)"
            @rename="(variables) => renameTable(index, variables)"
            @remove="removeTable(index)"
          />

          <p v-if="!tupleBindings.length" class="empty-hint" data-testid="argument-set-no-tables">
            No tables yet.
          </p>

          <form class="add-row" data-testid="argument-set-add-table" @submit.prevent="addTable">
            <FormField label="Variables" hint="Space-separated, as the clause declares them — city, or postcode state.">
              <input
                v-model="newTableVariables"
                class="text-input"
                data-testid="argument-set-new-table-variables"
                placeholder="city"
              >
            </FormField>
            <button type="submit" class="ghost-button" :disabled="!newTableVariables.trim()">Add table</button>
          </form>
        </section>

        <section class="group">
          <SectionLabel as="h3" size="md">Numbers</SectionLabel>
          <p class="group-hint">
            LIMIT and OFFSET values, named by the placeholder they fill. A query
            group takes these too, passed through to whichever of its member
            queries declares that name.
          </p>

          <div
            v-for="(scalar, index) in scalarBindings"
            :key="scalar.id || index"
            class="scalar-binding"
            data-testid="argument-set-scalar-binding"
          >
            <FormField label="Kind">
              <select
                class="text-input"
                :value="scalar.parameterKind"
                @change="updateScalar(index, { parameterKind: ($event.target as HTMLSelectElement).value as 'limit' | 'offset' })"
              >
                <option value="limit">LIMIT</option>
                <option value="offset">OFFSET</option>
              </select>
            </FormField>
            <FormField label="Name">
              <input
                :value="scalar.parameterName"
                class="text-input"
                @input="updateScalar(index, { parameterName: ($event.target as HTMLInputElement).value })"
              >
            </FormField>
            <FormField label="Value">
              <input
                :value="scalar.numericValue"
                type="number"
                min="0"
                class="text-input"
                @input="updateScalar(index, { numericValue: Number(($event.target as HTMLInputElement).value) })"
              >
            </FormField>
            <button type="button" class="ghost-button" @click="removeScalar(index)">Remove</button>
          </div>

          <p v-if="!scalarBindings.length" class="empty-hint" data-testid="argument-set-no-scalars">
            No numbers yet.
          </p>

          <button type="button" class="ghost-button" data-testid="argument-set-add-scalar" @click="addScalar">
            Add number
          </button>
        </section>

        <!--
          The switcher turned around. "Here are my arguments, what accepts them"
          is a real question, and this is the only screen it can be asked from —
          which is most of the answer to what a rail entry for an argument set
          is for.
        -->
        <section class="group">
          <div class="fits-head">
            <SectionLabel as="h3" size="md">Fits</SectionLabel>
            <!--
              The filter chips are the verdict pills themselves: on, a chip
              wears its verdict's tone; off, it is neutral.
            -->
            <div v-if="fits.length" class="fits-filter" role="group" aria-label="Filter by fit">
              <button
                v-for="verdict in VERDICTS"
                :key="verdict"
                type="button"
                class="fits-chip"
                :aria-pressed="shownVerdicts.has(verdict)"
                :data-testid="`argument-set-fits-filter-${verdict}`"
                @click="toggleVerdict(verdict)"
              >
                <VerdictPill :verdict="verdict" :off="!shownVerdicts.has(verdict)">
                  {{ VERDICT_LABEL[verdict] }} <span class="fits-chip-count">{{ verdictCounts[verdict] }}</span>
                </VerdictPill>
              </button>
            </div>
          </div>

          <ul v-if="visibleFits.length" class="fits-list" data-testid="argument-set-fits">
            <li v-for="entry in visibleFits" :key="entry.id" class="fits-row">
              <span class="fits-name">{{ entry.name }}</span>
              <span v-if="entry.reason" class="fits-reason">{{ entry.reason }}</span>
              <VerdictPill :verdict="entry.verdict" size="xs" />
              <!--
                Kept in place, hidden, on a row that cannot open, so the pills
                still line up in one column.
              -->
              <button
                type="button"
                class="btn-compact fits-open"
                :class="{ 'fits-open--none': entry.verdict === 'mismatch' }"
                :disabled="entry.verdict === 'mismatch'"
                :aria-hidden="entry.verdict === 'mismatch'"
                :title="`Open ${entry.name} with this argument set`"
                data-testid="argument-set-open"
                @click="emit('open-callable', { id: entry.id, kind: entry.kind, argumentSetId: setId ?? null })"
              >
                <ArrowUpRight :size="12" /> Open
              </button>
            </li>
          </ul>
          <p v-else-if="fits.length" class="empty-hint fits-empty" data-testid="argument-set-fits-filtered">
            No query takes these arguments.
            <button
              v-if="!shownVerdicts.has('mismatch') && verdictCounts.mismatch > 0"
              type="button"
              class="btn-compact fits-open"
              data-testid="argument-set-fits-show-mismatch"
              @click="toggleVerdict('mismatch')"
            >
              Show {{ verdictCounts.mismatch }} with no match
            </button>
          </p>
          <p v-else class="empty-hint">Nothing in this library takes these arguments yet.</p>
        </section>

        <p v-if="saveError" class="save-error" data-testid="argument-set-error">{{ saveError }}</p>
      </div>
    </div>

    <div
      class="vertical-resizer"
      :class="{ hidden: rightPanelCollapsed }"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the inspector panel"
      title="Drag to resize · double-click to reset"
      @mousedown="startVerticalResize"
      @dblclick="resetPanelWidth"
    >
      <div class="resizer-handle"></div>
    </div>

    <div class="right-panel" :class="{ collapsed: rightPanelCollapsed }">
      <InspectorPanel
        v-model:active-tab="activeTab"
        v-model:collapsed="rightPanelCollapsed"
        :tabs="inspectorTabs"
        testid="argument-set-inspector"
      >
        <template #details>
          <EntityDetailsPanel
            ref="detailsPanelRef"
            v-bind="detailsProps"
            @update:name="setName = $event"
            @update:description="description = $event"
            @select-version="selectVersion"
            @copy-id="copyArgumentSetId"
            @delete="removeSet"
          />

          <!--
            Where it was made, as a link. Provenance rather than a fence: the
            same set serves any callable whose signature it matches, which is
            what the Fits list above is for.
          -->
          <div v-if="provenanceLabel" class="provenance" data-testid="argument-set-provenance">
            <span class="provenance-label">Made on</span>
            <button
              type="button"
              class="link-button"
              @click="emit('open-callable', { id: targetId!, kind: provenanceKind!, argumentSetId: setId ?? null })"
            >
              {{ provenanceLabel }}
            </button>
          </div>
        </template>

        <template #code>
          <CodeSnippetPanel :request="codeRequest" :unavailable="codeUnavailable" />
        </template>
      </InspectorPanel>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * One argument set: the parameters it fills, and what accepts them.
 *
 * The third of the three rail record pages, and deliberately the twin of
 * `TupleSetWorkArea` and `DataGraphWorkArea` in lifecycle — scratch, draft,
 * save, immutable versions — because a library holds all three the same way.
 *
 * Where it diverges is that its content is *composed* rather than authored. A
 * tuple set is one table you type or import; an argument set is a bundle of
 * parameters that normally comes from a callable's signature. On this screen
 * there is no callable to detect one from, so the parameters are added by hand
 * — a variable list makes a table, a placeholder name makes a number. That is what a set composed here *is*: an
 * assembly you then offer to whatever fits it.
 *
 * See `docs/concepts.md`.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { usePageTools, useScreenReport } from '../composables/usePageTools';
import { editorTools } from '../lib/webmcp/editorTools';
import { PageToolError } from '../lib/webmcp/pageTools';
import SaveBar from './shared/SaveBar.vue';
import FormField from './shared/FormField.vue';
import SectionLabel from './shared/SectionLabel.vue';
import CodeSnippetPanel from './shared/CodeSnippetPanel.vue';
import InspectorPanel, { type InspectorTab } from './shared/InspectorPanel.vue';
import EntityDetailsPanel from './shared/EntityDetailsPanel.vue';
import TupleBindingEditor from './query-work-area/TupleBindingEditor.vue';
import VerdictPill from './shared/VerdictPill.vue';
import { ArrowUpRight } from '@lucide/vue';
import type { SnippetRequest } from '@/lib/codeSnippets';
import { useArgumentSetsStore } from '@/composables/useArgumentSetsStore';
import { usePanelResize } from '@/composables/usePanelResize';
import { useApiClient } from '@/composables/useApiClient';
import { useActiveLibrary } from '@/composables/useActiveLibrary';
import { useScratchRecord } from '@/composables/useScratchRecord';
import { useEntityDraft } from '@/composables/useEntityDraft';
import { useTupleSetsStore } from '@/composables/useTupleSetsStore';
import { buildQuerySignature, compatibility, type CompatibilityVerdict } from '@/lib/argumentSignature';
import { pinBindings, referencesOf } from '@/lib/tupleSetReferences';
import { NO_STAMPS, stampsOf, type EntityStamps } from '@/lib/entityStamps';
import type {
  ArgumentScalarBinding,
  ArgumentSetDraftBody,
  ArgumentTupleBinding,
} from '@/types/argument-sets';
import { useRecordPane } from '@/composables/useRecordPane';

/** Tells the workspace when the open record has loaded, so it can lift its placeholder. */
const recordPane = useRecordPane();

const props = defineProps<{
  argumentSetId?: string | null;
  scratchId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'scratch-saved', payload: { id: string; name: string; libraryId: string }): void;
  (e: 'argument-set-deleted'): void;
  (e: 'open-callable', payload: { id: string; kind: 'query' | 'queryGroup'; argumentSetId: string | null }): void;
}>();

const store = useArgumentSetsStore();
const tupleSetsStore = useTupleSetsStore();
const apiClient = useApiClient();
const { activeLibraryId } = useActiveLibrary();

const setId = ref<string | null>(props.argumentSetId ?? null);
const setName = ref('');
const description = ref('');
const scope = ref<'query' | 'queryGroup' | null>(null);
const targetId = ref<string | null>(null);
const setLibraryId = ref<string | null>(null);
const setCreatedAt = ref<string | null>(null);
/** When the set was made and last changed, and by whom, for the Details footer. */
const setStamps = ref<EntityStamps>(NO_STAMPS);

const tupleBindings = ref<ArgumentTupleBinding[]>([]);
const scalarBindings = ref<ArgumentScalarBinding[]>([]);

const versions = ref<Array<{
  id: string;
  version: number;
  dateModified?: string;
  dateCreated?: string;
  createdBy?: string | null;
}>>([]);
const currentVersionId = ref<string | null>(null);
const loadedVersionId = ref<string | null>(null);

const isSaving = ref(false);
const isDeleting = ref(false);
const saveError = ref<string | null>(null);
const newTableVariables = ref('');
const fits = ref<Array<{
  id: string;
  name: string;
  kind: 'query' | 'queryGroup';
  verdict: CompatibilityVerdict;
  reason: string;
}>>([]);

/*
 * Which verdicts the Fits list shows. A set that matches nothing is usually
 * most of the library, so No match starts hidden and is one click away.
 */
const VERDICTS: CompatibilityVerdict[] = ['fits', 'partial', 'mismatch'];
const VERDICT_LABEL: Record<CompatibilityVerdict, string> = {
  fits: 'Matches',
  partial: 'Partial',
  mismatch: 'No match',
};
const shownVerdicts = ref(new Set<CompatibilityVerdict>(['fits', 'partial']));

function toggleVerdict(verdict: CompatibilityVerdict) {
  const next = new Set(shownVerdicts.value);
  if (next.has(verdict)) next.delete(verdict);
  else next.add(verdict);
  shownVerdicts.value = next;
}

const verdictCounts = computed(() => {
  const counts: Record<CompatibilityVerdict, number> = { fits: 0, partial: 0, mismatch: 0 };
  for (const entry of fits.value) counts[entry.verdict] += 1;
  return counts;
});

/** Matches first, then partial, then no match; by name within each. */
const visibleFits = computed(() => fits.value
  .filter(entry => shownVerdicts.value.has(entry.verdict))
  .sort((a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict) || a.name.localeCompare(b.name)));

/* --------------------------------------------------------------- editing */

const bareVariables = (input: string): string[] =>
  input.split(/[\s,]+/).map(part => part.trim().replace(/^\?/, '')).filter(Boolean);

function addTable() {
  const variables = bareVariables(newTableVariables.value);
  if (!variables.length) return;
  const signature = [...variables].sort().join('|');
  if (tupleBindings.value.some(binding => [...binding.variables].sort().join('|') === signature)) {
    toast.error('This set already has a table over those variables.');
    return;
  }
  tupleBindings.value = [...tupleBindings.value, { tupleSignature: signature, variables, rows: [] }];
  newTableVariables.value = '';
  markEdited();
}

/**
 * Rename a table's variables.
 *
 * A set on this screen has no callable to take a signature from, so the names
 * are typed — and a typo was permanent: the table could be neither renamed nor
 * removed, and a table is matched to a clause by exactly these names.
 *
 * Values follow their column rather than their name: the term in the first
 * column stays in the first column. Renaming `city` to `cityName` keeps what
 * was typed under it; a rename that drops a column drops that column's values
 * with it, which is what removing a variable means.
 */
function renameTable(index: number, variables: string[]) {
  const existing = tupleBindings.value[index];
  if (!existing || !variables.length) return;
  const signature = [...variables].sort().join('|');
  if (tupleBindings.value.some((binding, at) => at !== index
    && [...binding.variables].sort().join('|') === signature)) {
    toast.error('This set already has a table over those variables.');
    return;
  }

  const rows = existing.rows.map((row) => ({
    ...row,
    values: Object.fromEntries(
      variables.flatMap((name, position) => {
        const previous = existing.variables[position];
        const value = previous === undefined ? undefined : row.values[previous.replace(/^\?/, '')];
        return value === undefined ? [] : [[name, value] as const];
      }),
    ),
  }));

  updateBinding(index, { ...existing, tupleSignature: signature, variables, rows });
}

function removeTable(index: number) {
  tupleBindings.value = tupleBindings.value.filter((_, at) => at !== index);
  markEdited();
}

function updateBinding(index: number, binding: ArgumentTupleBinding) {
  tupleBindings.value = tupleBindings.value.map((existing, at) => (at === index ? binding : existing));
  markEdited();
}

/**
 * The bindings as the API takes them, with `position` stamped from the order
 * on screen, so a table keeps the place it was given.
 */
function positionedBindings(tuples: typeof tupleBindings.value = tupleBindings.value) {
  return {
    tupleBindings: tuples.map((binding, position) => ({ ...binding, position })),
    scalarBindings: scalarBindings.value,
  };
}

/**
 * Load enough of the library's tuple sets for every linked reference to be
 * describable and pinnable.
 *
 * Called before a save because pinning reads `TupleSet.currentVersion` out of
 * the store, and on load because the references shown on this screen arrive as
 * bare version IRIs from the server.
 */
async function warmReferences(): Promise<void> {
  const references = tupleBindings.value.flatMap(binding => referencesOf(binding));
  if (!references.length) return;
  await tupleSetsStore.resolveReferences(
    references,
    setLibraryId.value || activeLibraryId.value,
  );
}

function addScalar() {
  scalarBindings.value = [...scalarBindings.value, {
    parameterKind: 'limit', parameterName: '', numericValue: 100,
  }];
  markEdited();
}

function updateScalar(index: number, patch: Partial<ArgumentScalarBinding>) {
  scalarBindings.value = scalarBindings.value.map((existing, at) =>
    (at === index ? { ...existing, ...patch } : existing));
  markEdited();
}

function removeScalar(index: number) {
  scalarBindings.value = scalarBindings.value.filter((_, at) => at !== index);
  markEdited();
}

/* ---------------------------------------------------------- scratch/draft */

const { isScratch } = useScratchRecord({
  scratchId: () => props.scratchId ?? null,
  missingMessage: 'That scratch argument set is not in this browser',
  track: [setName, description, tupleBindings, scalarBindings],
  hydrate: (record) => {
    const body = (record.body ?? {}) as Partial<ArgumentSetDraftBody> & { description?: string };
    setName.value = record.name;
    description.value = body.description ?? '';
    scope.value = body.scope ?? null;
    targetId.value = body.targetId ?? null;
    tupleBindings.value = body.tupleBindings ?? [];
    scalarBindings.value = body.scalarBindings ?? [];
  },
  collect: (record) => ({
    name: setName.value || record.name,
    body: {
      description: description.value,
      scope: scope.value,
      targetId: targetId.value,
      basedOnVersion: null,
      ...positionedBindings(),
    },
  }),
});

/*
 * The draft lifecycle every versioned work area shares. This screen marks its
 * own edits — a change to the bindings through one of the handlers above —
 * rather than watching its fields, so loading a set and swapping to another
 * one are never edits, and a rename or a description is not one either.
 */
const {
  locallySavedAt,
  editCount,
  notPersisted: draftNotKept,
  removeDraft,
  cancelDraftSave,
  scheduleDraftSave,
  discardDraft: discardEntityDraft,
} = useEntityDraft<ArgumentSetDraftBody & { description: string }>({
  section: 'argumentSet',
  id: () => setId.value,
  enabled: () => !isScratch.value,
  libraryId: () => setLibraryId.value || activeLibraryId.value,
  name: () => setName.value,
  description: () => description.value || null,
  editorBody: () => ({
    description: description.value,
    scope: scope.value,
    targetId: targetId.value,
    basedOnVersion: null,
    tupleBindings: tupleBindings.value,
    scalarBindings: scalarBindings.value,
  }),
  // Discard reloads the set from the server rather than restoring a body.
  applyBody: () => {},
});

/** Debounced, like every other record page's draft: a keystroke is not a save. */
function markEdited() {
  scheduleDraftSave();
}

function discardDraft() {
  discardEntityDraft();
  void load();
}

/* ------------------------------------------------------------- inspector */

const workAreaRef = ref<HTMLElement | null>(null);
const {
  panelWidthPercent: leftPanelWidth,
  startResize: startVerticalResize,
  isResizing: isResizingVertical,
  collapsed: rightPanelCollapsed,
  resetWidth: resetPanelWidth,
} = usePanelResize({
  containerRef: workAreaRef,
  storageKey: 'argumentSet',
  collapsible: true,
  initialWidthPercent: 62,
});

const activeTab = ref('details');

const inspectorTabs = computed<InspectorTab[]>(() => [
  { id: 'details', label: 'Details' },
  { id: 'code', label: 'Code' },
]);

const detailsPanelRef = ref<InstanceType<typeof EntityDetailsPanel> | null>(null);

function promptForNameInDetails() {
  activeTab.value = 'details';
  rightPanelCollapsed.value = false;
  void nextTick(() => detailsPanelRef.value?.focusName());
}

const currentVersionNumber = computed(
  () => versions.value.find(version => version.id === currentVersionId.value)?.version ?? null,
);

const versionOptions = computed(() =>
  [...versions.value]
    .sort((a, b) => b.version - a.version)
    .map(version => ({
      value: version.id,
      label: String(version.version),
      // An argument set version has no comment field at all — the API's PATCH
      // accepts nothing but an empty body (#210) — so the column stays blank
      // and there is nothing to annotate.
      comment: null,
      dateModified: version.dateModified ?? version.dateCreated ?? null,
      createdBy: version.createdBy ?? null,
    })),
);

const provenanceKind = computed(() => scope.value);
const provenanceLabel = computed(() => {
  if (!targetId.value || !scope.value) return null;
  return scope.value === 'query' ? 'the query it was made on' : 'the group it was made on';
});

const detailsProps = computed(() => ({
  name: setName.value,
  description: description.value,
  isScratch: isScratch.value,
  entityId: isScratch.value ? null : (setId.value || null),
  entityNoun: 'argument set',
  showBackend: false,
  showSignature: false,
  versionOptions: versionOptions.value,
  selectedVersion: loadedVersionId.value,
  currentVersion: currentVersionId.value,
  // Every version is created current and there is no "point at an older one"
  // story yet, so the control is absent rather than present and inert.
  canSetCurrentVersion: false,
  editCount: editCount.value,
  draftSavedAt: locallySavedAt.value,
  draftSelected: editCount.value > 0,
  ...(isScratch.value ? NO_STAMPS : setStamps.value),
  createdAt: isScratch.value ? null : setCreatedAt.value,
  canDelete: !isScratch.value && !!setId.value,
  deleting: isDeleting.value,
}));

const codeRequest = computed<SnippetRequest>(() => ({
  method: 'POST',
  url: '/argument-sets',
  body: {
    name: setName.value || 'My arguments',
    libraryId: setLibraryId.value || activeLibraryId.value || 'urn:sqlib:library:…',
    // Pinned, because the snippet is the request a save would send: a linked
    // tuple set travels as `tupleSetVersions`, and the editor's own reference
    // field is not something the body schema accepts.
    ...positionedBindings(pinBindings(tupleBindings.value, tupleSetsStore.currentVersionIdOf).bindings),
  },
}));

const codeUnavailable = computed(() =>
  (activeLibraryId.value || setLibraryId.value) ? null : 'Choose a library first.');

/* ------------------------------------------------------------------ fits */

/**
 * Which callables in this library take these arguments.
 *
 * Judged with the same `compatibility` the switcher uses on a callable's
 * screen, read the other way round: there, one query against many sets; here,
 * one set against many callables. A mismatch is kept in the list, and the
 * filter above it hides mismatches until the person asks for them.
 */
async function loadFits() {
  const libraryId = setLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    fits.value = [];
    return;
  }
  try {
    const queries = (await apiClient.listQueries({ library: libraryId }))
      .filter(query => (query.isPartOf ?? []).includes(libraryId));

    /*
     * A query's signature lives on its version, not on the listing, so this is
     * one request per query — the same shape `loadCurrentVersions` takes for
     * the tuple-set switcher, and bounded by how many queries a library has.
     * A version that will not load contributes no row rather than an
     * unjudgeable one.
     */
    const rows = await Promise.all(queries.map(async (query) => {
      if (!query.currentVersionNumber) return null;
      try {
        const { data } = await apiClient.getQueryVersion(query.id, query.currentVersionNumber);
        /*
         * An input tuple names its members, a member names its variable, and a
         * variable carries the name. All three arrive in the one expanded
         * response, so the chain is walked here rather than paid for as three
         * more requests per query.
         */
        const variableNameById = new Map((data.inputs ?? []).map(input => [input.id, input.variableName]));
        const memberById = new Map((data.tupleMembers ?? []).map(member => [member.id, member]));
        const valuesInputs = (data.inputTuples ?? []).map(tuple =>
          (tuple.memberEntries ?? [])
            .map(memberId => memberById.get(memberId))
            .filter((member): member is NonNullable<typeof member> => member !== undefined)
            .sort((a, b) => a.position - b.position)
            .map(member => variableNameById.get(member.variable) ?? '')
            .map(name => name.replace(/^\?/, ''))
            .filter(name => name.length > 0));

        const signature = buildQuerySignature({
          valuesInputs,
          limitParameters: (data.limitParameters ?? []).map(parameter => String(parameter.name ?? '')),
          offsetParameters: (data.offsetParameters ?? []).map(parameter => String(parameter.name ?? '')),
        });
        const verdict = compatibility(signature, tupleBindings.value);
        return { id: query.id, name: query.name, kind: 'query' as const, verdict: verdict.verdict, reason: verdict.reason };
      } catch {
        return null;
      }
    }));
    fits.value = rows.filter((row): row is NonNullable<typeof row> => row !== null);
  } catch {
    // A listing this screen could not read is an empty Fits list, not a broken
    // page: everything else here still works without it.
    fits.value = [];
  }
}

/* ------------------------------------------------------------- lifecycle */

const canSave = computed(() =>
  setName.value.trim().length > 0
  && (tupleBindings.value.length > 0 || scalarBindings.value.length > 0));

function selectVersion(versionId: string) {
  loadedVersionId.value = versionId;
}

async function copyArgumentSetId() {
  if (!setId.value) return;
  try {
    await navigator.clipboard.writeText(setId.value);
    toast.success('Argument set ID copied');
  } catch {
    toast.error('Could not copy the ID');
  }
}

/** Which `load` call is the latest, so a slow reply for a set already left is dropped. */
let loadSequence = 0;

/**
 * Load the open set, in one step: the record and its versions are fetched
 * together and applied together, and a switch keeps the last set on screen
 * until this one is whole rather than emptying it first.
 */
async function load() {
  const id = setId.value;
  if (!id) return;
  const sequence = ++loadSequence;
  try {
    const [detail, setVersions] = await Promise.all([
      store.getArgumentSet(id),
      store.loadVersions(id).catch((error: unknown) => {
        console.error('[ArgumentSetWorkArea] Could not read the versions of', id, error);
        return [] as Awaited<ReturnType<typeof store.loadVersions>>;
      }),
    ]);
    if (sequence !== loadSequence) return;

    setName.value = detail.name;
    description.value = detail.description ?? '';
    scope.value = detail.scope ?? null;
    targetId.value = detail.targetId ?? null;
    setLibraryId.value = detail.libraryId ?? null;
    setCreatedAt.value = detail.dateCreated ?? null;
    setStamps.value = stampsOf(detail);
    currentVersionId.value = detail.currentVersionId ?? null;
    loadedVersionId.value = detail.currentVersionId ?? null;
    tupleBindings.value = detail.currentVersion?.tupleBindings ?? detail.tupleBindings ?? [];
    scalarBindings.value = detail.currentVersion?.scalarBindings ?? detail.scalarBindings ?? [];
    versions.value = setVersions;
    await Promise.all([loadFits(), warmReferences()]);
  } catch (error) {
    // Never the last set's bindings under this one's id, where a save would land them.
    if (sequence === loadSequence) clearRecord();
    toast.error(error instanceof Error ? error.message : 'Failed to load the argument set');
  }
}

async function save(payload?: { name?: string }) {
  if (!canSave.value) return;
  const libraryId = setLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    toast.error('Choose a library first.');
    return;
  }

  isSaving.value = true;
  saveError.value = null;
  try {
    /*
     * Saving is where a linked tuple set stops floating: the reference is
     * resolved to the version current *now* and written as that version, so
     * this saved set keeps meaning what it meant however the tuple set moves
     * afterwards (`docs/explanation/versioning-and-immutability.md`). A
     * reference with nothing to pin to stops the save rather than being
     * dropped out of it — a set silently missing one of its sources runs and
     * answers wrongly.
     */
    await warmReferences();
    const pinned = pinBindings(tupleBindings.value, tupleSetsStore.currentVersionIdOf);
    if (pinned.unresolved.length > 0) {
      toast.error('A linked tuple set has no saved version to pin to. Save the tuple set, or unlink it, then try again.');
      return;
    }

    const bindings = positionedBindings(pinned.bindings);
    if (!setId.value) {
      const created = await store.createArgumentSet({
        name: (payload?.name ?? setName.value).trim(),
        description: description.value.trim() || undefined,
        libraryId,
        scope: scope.value,
        targetId: targetId.value,
        ...bindings,
      });
      setId.value = created.id;
      setLibraryId.value = created.libraryId ?? libraryId;
      currentVersionId.value = created.currentVersionId ?? null;
      loadedVersionId.value = created.currentVersionId ?? null;
      versions.value = await store.loadVersions(created.id);
      emit('scratch-saved', { id: created.id, name: created.name, libraryId });
      toast.success('Saved v1');
    } else {
      const version = await store.createVersion(setId.value, bindings);
      currentVersionId.value = version.id;
      loadedVersionId.value = version.id;
      versions.value = await store.loadVersions(setId.value);
      toast.success(`Saved v${version.version}`);
    }
    cancelDraftSave();
    removeDraft();
    await loadFits();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save the argument set';
    saveError.value = message;
    toast.error(message);
  } finally {
    isSaving.value = false;
  }
}

/*
 * The argument set's page tools, for an agent in this browser (WebMCP). See
 * docs/design/webmcp.md.
 */
usePageTools([
  ...editorTools({
    area: 'argumentSet',
    noun: 'argument set',
    language: 'values',
    details: {
      getName: () => setName.value,
      setName: (name) => { setName.value = name; markEdited(); },
      getDescription: () => description.value,
      setDescription: (value) => { description.value = value; markEdited(); },
    },
    save: {
      start: async () => {
        await save();
        if (saveError.value) throw new PageToolError(saveError.value);
      },
      canSave: () => canSave.value && !isSaving.value,
      needsName: () => !setName.value.trim(),
    },
    discard: {
      start: discardDraft,
      hasDraft: () => !isScratch.value && editCount.value > 0,
    },
    targets: {
      save: '[data-testid="save"]',
      name: '[data-testid="details-name"]',
      discard: '[data-testid="discard-draft"]',
    },
  }),
  {
    name: 'argumentSet.setValues',
    title: 'Set values',
    description: 'Set the tables and LIMIT/OFFSET values of the open argument set. Each entry of arguments is a SPARQL Results JSON document for one table, matched by head.vars; a table over the same variables is replaced, others are kept.',
    inputSchema: {
      type: 'object',
      properties: {
        arguments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              head: { type: 'object', properties: { vars: { type: 'array', items: { type: 'string' } } }, required: ['vars'] },
              results: { type: 'object', properties: { bindings: { type: 'array', items: { type: 'object' } } }, required: ['bindings'] },
            },
            required: ['head', 'results'],
          },
        },
        limits: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'integer', minimum: 0 } }, required: ['name', 'value'] },
        },
        offsets: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'integer', minimum: 0 } }, required: ['name', 'value'] },
        },
      },
      additionalProperties: false,
    },
    execute: (input) => {
      type ArgumentInput = { head: { vars: string[] }; results: { bindings: ArgumentTupleBinding['rows'][number]['values'][] } };
      type ScalarInput = { name: string; value: number };
      const key = (variables: string[]) => [...variables].sort().join('|');
      const tables = ((input.arguments ?? []) as ArgumentInput[]).map((argument) => {
        const variables = argument.head.vars.map((name) => name.replace(/^[?$]/, ''));
        return { tupleSignature: key(variables), variables, rows: argument.results.bindings.map((values) => ({ values })) };
      });
      const scalars: ArgumentScalarBinding[] = [
        ...((input.limits ?? []) as ScalarInput[]).map((entry) => ({ parameterKind: 'limit' as const, parameterName: entry.name, numericValue: entry.value })),
        ...((input.offsets ?? []) as ScalarInput[]).map((entry) => ({ parameterKind: 'offset' as const, parameterName: entry.name, numericValue: entry.value })),
      ];
      tupleBindings.value = [
        ...tupleBindings.value.filter((binding) => !tables.some((table) => table.tupleSignature === key(binding.variables))),
        ...tables,
      ];
      scalarBindings.value = [
        ...scalarBindings.value.filter((binding) => !scalars.some((next) => next.parameterKind === binding.parameterKind && next.parameterName === binding.parameterName)),
        ...scalars,
      ];
      markEdited();
      return { ok: true, tables: tupleBindings.value.length, scalars: scalarBindings.value.length };
    },
  },
]);

useScreenReport(() => ({
  kind: 'argumentSet',
  id: setId.value,
  name: setName.value,
  description: description.value || null,
  state: isScratch.value ? 'scratch' : (editCount.value > 0 ? 'draft' : 'saved'),
  version: currentVersionNumber.value ?? null,
  scope: scope.value,
  targetId: targetId.value,
  tables: tupleBindings.value.map((binding) => ({ variables: binding.variables, rows: binding.rows.length })),
  scalars: scalarBindings.value.map((binding) => ({ kind: binding.parameterKind, name: binding.parameterName, value: binding.numericValue })),
  canSave: canSave.value,
  lastError: saveError.value,
}));

async function removeSet() {
  if (!setId.value) return;
  isDeleting.value = true;
  try {
    await store.deleteArgumentSet(setId.value);
    removeDraft();
    emit('argument-set-deleted');
    toast.success('Argument set deleted');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to delete the argument set');
  } finally {
    isDeleting.value = false;
  }
}

onMounted(() => {
  const id = setId.value;
  if (id) void recordPane.track(id, load());
});

watch(() => props.argumentSetId, (next) => {
  /*
   * The screen swaps sets in place rather than being rebuilt per id. A pending
   * autosave belongs to the set that was open, and would otherwise write its
   * body under the new id. The set on screen stays until `load` replaces all
   * of it at once; only leaving every set empties it.
   */
  cancelDraftSave();
  setId.value = next ?? null;
  saveError.value = null;
  if (next) {
    void recordPane.track(next, load());
    return;
  }
  recordPane.cancel();
  loadSequence += 1;
  clearRecord();
});

/** Empty the screen: no set open, or the one asked for could not be read. */
function clearRecord() {
  setName.value = '';
  description.value = '';
  scope.value = null;
  targetId.value = null;
  setLibraryId.value = null;
  setCreatedAt.value = null;
  setStamps.value = NO_STAMPS;
  versions.value = [];
  currentVersionId.value = null;
  loadedVersionId.value = null;
  tupleBindings.value = [];
  scalarBindings.value = [];
  fits.value = [];
}
</script>

<style scoped>
.argument-set-work-area {
  display: flex;
  height: 100%;
  min-width: 0;
}

.left-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.left-panel.resizing {
  user-select: none;
}

.body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group-hint,
.empty-hint {
  margin: 0;
  font-size: var(--text-body);
  color: var(--ink-muted);
}

.empty-hint {
  font-style: italic;
}

.add-row,
.scalar-binding {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}


.text-input {
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  font-size: var(--text-body-lg);
  min-width: 140px;
}

.ghost-button,
.link-button {
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
  font-size: var(--text-body);
  color: var(--action);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius);
}

.ghost-button {
  border-color: var(--border-default);
  color: inherit;
}

.ghost-button:disabled,
.link-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.fits-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-4);
  justify-content: space-between;
}

.fits-filter {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

/* The chip is a bare button around a VerdictPill, which draws it. */
.fits-chip {
  padding: 0;
  border: none;
  border-radius: var(--radius-full);
  background: none;
  cursor: pointer;
}

.fits-chip:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring);
  outline-offset: 1px;
}

.fits-chip-count {
  font-weight: var(--weight-medium);
  opacity: 0.75;
}

.fits-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.fits-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-height: 36px;
  border-top: 1px solid var(--border-subtle);
  font-size: var(--text-body-lg);
}

.fits-row:first-child {
  border-top: none;
}

.fits-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fits-reason {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

.fits-open {
  height: var(--control-h-sm);
  padding: 0 var(--space-4);
  font-size: var(--text-label);
}

.fits-open--none {
  visibility: hidden;
}

.fits-empty {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.provenance {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-4) var(--space-5);
  font-size: var(--text-body);
}

.provenance-label {
  color: var(--ink-muted);
}

.save-error {
  margin: 0;
  color: var(--danger);
  font-size: var(--text-body);
}

.vertical-resizer {
  width: 6px;
  cursor: col-resize;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.vertical-resizer.hidden {
  display: none;
}

.resizer-handle {
  width: 2px;
  height: 32px;
  background: var(--gray-600);
  border-radius: var(--radius-sm);
}

.right-panel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.right-panel.collapsed {
  flex: 0 0 48px;
}
</style>
