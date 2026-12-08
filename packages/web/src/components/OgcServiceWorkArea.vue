<template>
  <div ref="workAreaRef" class="ogc-service-work-area">
    <div
      class="left-panel"
      :class="{ resizing: isResizingVertical }"
      :style="{ width: rightPanelCollapsed ? 'calc(100% - 48px)' : leftPanelWidth + '%' }"
    >
      <SaveBar
        :title="serviceName"
        noun="OGC service"
        :is-scratch="isScratch"
        :pin-id="serviceId || null"
        :current-version-number="currentVersionNumber"
        :edit-count="editCount"
        :draft-not-kept="draftNotKept"
        :saving="isSaving"
        :can-save="canSave"
        :needs-name="!serviceName.trim()"
        :show-format="false"
        :show-diff="false"
        :show-edit="false"
        :show-more="false"
        @save="save"
        @needs-name="promptForNameInDetails"
        @discard="discardDraft"
      />

      <div class="body">
        <section class="group">
          <SectionLabel as="h3" size="md">Service</SectionLabel>
          <div class="service-fields">
            <FormField label="Path">
              <input
                v-model="path"
                class="control control-mono path-input"
                :class="{ 'control-invalid': path !== '' && !pathValid }"
                data-testid="ogc-service-path"
                spellcheck="false"
                :title="pathValid || path === '' ? undefined : 'One to three segments of a-z, 0-9 and -'"
              >
            </FormField>
            <FormField label="URL" as="div" grow>
              <div class="url-row">
                <a
                  v-if="pathValid && serviceId && !isScratch"
                  class="url-text"
                  :href="serviceUrl"
                  target="_blank"
                  rel="noopener"
                  data-testid="ogc-service-url"
                >{{ serviceUrl }}</a>
                <span v-else class="url-text url-text--pending" data-testid="ogc-service-url">{{ serviceUrl }}</span>
                <CopyButton :text="pathValid ? serviceUrl : ''" subject="service URL" size="sm" testid="ogc-service-copy-url" />
                <a
                  v-if="mapUrl"
                  class="btn-compact map-link"
                  :href="mapUrl"
                  target="_blank"
                  rel="noopener"
                  data-testid="ogc-service-map"
                >
                  <MapIcon :size="13" />
                  Open map
                </a>
              </div>
            </FormField>
          </div>
          <div class="service-fields">
            <FormField label="Backend" grow>
              <select v-model="config.backend" class="control" data-testid="ogc-service-backend">
                <option value="">—</option>
                <option v-for="backend in backendOptions" :key="backend.id" :value="backend.id">{{ backend.name }}</option>
              </select>
            </FormField>
            <FormField label="Page size" class="field-number" title="Items per page when a request sets no limit.">
              <input v-model.number="config.pageSize" class="control" type="number" min="1" :max="config.pageSizeMax" data-testid="ogc-service-page-size">
            </FormField>
            <FormField label="Max page size" class="field-number" title="The largest limit a request can set. A larger limit is cut to this.">
              <input v-model.number="config.pageSizeMax" class="control" type="number" min="1" max="10000" data-testid="ogc-service-page-max">
            </FormField>
          </div>
        </section>

        <ul v-if="problems.length" class="problems" data-testid="ogc-service-problems">
          <li v-for="problem in problems" :key="problem" class="problem">
            <TriangleAlert :size="13" class="problem-icon" />
            <span>{{ problem }}</span>
          </li>
        </ul>

        <section class="group">
          <div class="group-head">
            <SectionLabel as="h3" size="md">Queries</SectionLabel>
            <a
              class="help-link"
              :href="FEATURES_DOC"
              target="_blank"
              rel="noopener"
              title="OGC API Features"
              aria-label="OGC API Features"
            ><CircleHelp :size="13" /></a>
          </div>

          <ul class="slots" data-testid="ogc-service-slots">
            <li
              v-for="slot in OGC_SLOTS"
              :key="slot"
              class="slot"
              :class="{ selected: selectedSlot === slot }"
              :data-testid="`ogc-slot-${slot}`"
              tabindex="0"
              @click="selectSlot(slot)"
              @keydown.enter.self="selectSlot(slot)"
            >
              <div class="slot-head">
                <span class="slot-label" :title="SLOT_ROUTE[slot]">{{ SLOT_LABEL[slot] }}</span>
                <template v-if="pinnedOf(slot)">
                  <NuxtLink class="query-link" :to="queryLink(slot)" @click.stop>{{ pinnedOf(slot)!.queryName }}</NuxtLink>
                  <span class="version-pill">v{{ pinnedOf(slot)!.version }}</span>
                  <template v-if="newerOf(slot)">
                    <span class="newer-icon" title="Newer version available" aria-label="Newer version available"><Info :size="13" aria-hidden="true" /></span>
                    <button
                      type="button"
                      class="btn-compact"
                      :data-testid="`ogc-slot-use-${slot}`"
                      @click.stop="useNewer(slot)"
                    >Use v{{ newerOf(slot)!.version }}</button>
                  </template>
                </template>
                <div v-else class="slot-picker" @click.stop>
                  <SearchSelect
                    :model-value="null"
                    :options="queryOptions"
                    :placeholder="slot === 'queryables' ? 'None' : 'Choose a query'"
                    :test-id="`ogc-slot-pick-${slot}`"
                    :aria-label="`${SLOT_LABEL[slot]} query`"
                    @update:model-value="(queryId) => chooseQuery(slot, queryId)"
                  />
                </div>
              </div>
              <div v-if="chipsOf(slot).length" class="chips">
                <span
                  v-for="chip in chipsOf(slot)"
                  :key="chip.label"
                  class="chip"
                  :class="{ 'chip--missing': chip.state === 'missing' }"
                  :title="chip.title"
                >{{ chip.label }}</span>
              </div>
            </li>
          </ul>

          <InlineNote v-if="saveError" tone="danger" data-testid="ogc-service-error">{{ saveError }}</InlineNote>
        </section>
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
        testid="ogc-service-inspector"
      >
        <template #query>
          <div v-if="selectedSlot" class="editor" data-testid="ogc-slot-editor">
            <section class="editor-group">
              <SectionLabel as="h4">{{ SLOT_LABEL[selectedSlot] }}</SectionLabel>
              <div class="field-row">
                <FormField label="Query" as="div" grow>
                  <SearchSelect
                    :model-value="selectedPin?.queryId ?? null"
                    :options="queryOptions"
                    placeholder="Choose a query"
                    :empty-label="selectedSlot === 'queryables' ? 'None' : undefined"
                    test-id="ogc-slot-query"
                    aria-label="Query"
                    @update:model-value="(queryId) => chooseQuery(selectedSlot!, queryId)"
                  />
                </FormField>
                <FormField label="Version" class="field-number">
                  <select
                    class="control"
                    data-testid="ogc-slot-version"
                    :value="config[SLOT_FIELD[selectedSlot]]"
                    :disabled="!selectedPin"
                    @change="config[SLOT_FIELD[selectedSlot!]] = ($event.target as HTMLSelectElement).value"
                  >
                    <option v-for="version in selectedVersions" :key="version.id" :value="version.id">v{{ version.version }}</option>
                  </select>
                </FormField>
              </div>
              <InlineNote v-if="signatureError" tone="danger">{{ signatureError }}</InlineNote>
            </section>

            <template v-if="selectedSignature">
              <div v-if="reservedGroups.length" class="name-columns">
                <section v-for="group in reservedGroups" :key="group.direction" class="editor-group">
                  <SectionLabel as="h4">{{ group.label }}</SectionLabel>
                  <ul class="reserved" :data-testid="`ogc-reserved-${group.direction}`">
                    <li
                      v-for="row in group.rows"
                      :key="row.label"
                      class="reserved-row"
                      :class="{ 'reserved-row--absent': !row.present, 'reserved-row--optional': !row.required, 'reserved-row--required': row.required }"
                      :title="reservedTitle(row)"
                    >
                      <CircleCheck v-if="row.present" :size="14" class="reserved-icon reserved-icon--present" />
                      <CircleX v-else-if="row.required" :size="14" class="reserved-icon reserved-icon--missing" />
                      <Circle v-else :size="14" class="reserved-icon" />
                      <span class="mono">{{ row.label }}</span>
                      <button
                        v-if="row.line"
                        type="button"
                        class="line-link"
                        :title="`Show line ${row.line}`"
                        @click="showLine(row.line)"
                      >L{{ row.line }}</button>
                    </li>
                  </ul>
                </section>
              </div>
              <div v-if="variableGroups.length" class="name-columns">
                <section v-for="group in variableGroups" :key="group.label" class="editor-group">
                  <SectionLabel as="h4" :count="group.rows.length">{{ group.label }}</SectionLabel>
                  <ul class="reserved">
                    <li v-for="row in group.rows" :key="row.name" class="reserved-row" :title="group.title">
                      <span class="mono">?{{ row.name }}</span>
                      <button
                        v-if="row.line"
                        type="button"
                        class="line-link"
                        :title="`Show line ${row.line}`"
                        @click="showLine(row.line)"
                      >L{{ row.line }}</button>
                    </li>
                  </ul>
                </section>
              </div>
            </template>

            <section v-if="selectedQueryVersion" class="editor-group">
              <CodePeek
                ref="queryPeek"
                label="SPARQL"
                :content="selectedQueryVersion.queryString"
                content-type="application/sparql-query"
                :meta="`v${selectedQueryVersion.version}`"
                :collapsed-lines="12"
                test-id="ogc-slot-sparql"
              />
            </section>

            <section v-if="selectedQueryVersion" class="editor-group" data-testid="ogc-slot-run">
              <form class="run-row" @submit.prevent="runSlot">
                <label v-for="name in runInputs" :key="name" class="run-field">
                  <span class="mono">?{{ name }}</span>
                  <input
                    v-model="runValues[name]"
                    class="control control-mono"
                    spellcheck="false"
                    :list="name === 'collectionId' ? 'ogc-run-collections' : undefined"
                    :data-testid="`ogc-run-${name}`"
                  >
                </label>
                <datalist id="ogc-run-collections">
                  <option v-for="id in knownCollectionIds" :key="id" :value="id" />
                </datalist>
                <button
                  type="submit"
                  class="btn-compact btn-primary"
                  :disabled="!canRun"
                  :title="config.backend ? undefined : 'Choose a backend first.'"
                  data-testid="ogc-run"
                >
                  <Play :size="12" />Run
                </button>
              </form>
              <InlineNote v-if="runError" tone="danger" data-testid="ogc-run-error">{{ runError }}</InlineNote>
              <template v-if="runResult">
                <div class="group-head">
                  <SectionLabel as="h4" :count="runResult.rows.length">Result</SectionLabel>
                  <span class="run-meta" data-testid="ogc-run-meta">{{ runMeta }}</span>
                </div>
                <div class="live-scroll">
                  <table class="live-table" data-testid="ogc-run-result">
                    <thead>
                      <tr><th v-for="name in runResult.vars" :key="name" class="mono">?{{ name }}</th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="(row, index) in runResult.rows.slice(0, RUN_ROWS_SHOWN)" :key="index">
                        <td v-for="name in runResult.vars" :key="name" :title="row[name]">{{ row[name] ?? '' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
            </section>

            <section v-if="selectedSlot === 'items'" class="editor-group">
              <div class="group-head">
                <SectionLabel as="h4" :count="config.jsonLdContext.length" title="The IRI of each property in GeoJSON-LD responses.">JSON-LD terms</SectionLabel>
                <button type="button" class="btn-compact add-button" data-testid="ogc-term-add" @click="addTerm">
                  <Plus :size="13" />
                  Add
                </button>
              </div>
              <div v-if="config.jsonLdContext.length" class="rows rows--terms">
                <span class="row-head">Property</span>
                <span class="row-head" title="The IRI that the property name stands for.">Property IRI</span>
                <span class="row-head" title="How the property's values are written in GeoJSON-LD.">Value</span>
                <span class="row-head" />
                <span />
                <template v-for="(row, index) in config.jsonLdContext" :key="index">
                  <select v-model="row.property" class="control control-mono" aria-label="Property" :data-testid="`ogc-term-property-${index}`">
                    <option value="">—</option>
                    <option v-for="column in withCurrent(itemProperties, row.property)" :key="column" :value="column">{{ column }}</option>
                  </select>
                  <input v-model="row.iri" class="control control-mono" aria-label="Property IRI" spellcheck="false" :data-testid="`ogc-term-iri-${index}`">
                  <select v-model="row.kind" class="control" aria-label="Value" :data-testid="`ogc-term-kind-${index}`">
                    <option value="literal">Plain literal</option>
                    <option value="iri">IRI</option>
                    <option value="datatype">Typed literal</option>
                    <option value="language">Language literal</option>
                  </select>
                  <DatatypeSelect
                    v-if="row.kind === 'datatype'"
                    :model-value="row.datatype || undefined"
                    :test-id="`ogc-term-datatype-${index}`"
                    @update:model-value="(value) => { row.datatype = value ?? ''; }"
                  />
                  <input
                    v-else-if="row.kind === 'language'"
                    v-model="row.language"
                    class="control control-mono"
                    aria-label="Language"
                    placeholder="en"
                    :data-testid="`ogc-term-language-${index}`"
                  >
                  <span v-else />
                  <button type="button" class="icon-control icon-control--sm" :title="`Remove ${row.property || 'term'}`" @click="config.jsonLdContext.splice(index, 1)">
                    <X />
                  </button>
                </template>
              </div>
            </section>
          </div>
          <EmptyState v-else title="No query selected" size="sm" />
        </template>

        <template #details>
          <EntityDetailsPanel
            ref="detailsPanelRef"
            v-bind="detailsProps"
            @update:name="serviceName = $event"
            @update:description="description = $event"
            @select-version="selectVersion"
            @set-current-version="setCurrentVersion"
            @annotate-version="annotateVersion"
            @select-draft="selectDraft"
            @copy-id="copyServiceId"
            @delete="removeService"
          />
        </template>
      </InspectorPanel>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * One OGC service: its path and URL, its backend, its five queries, and its
 * versions. See `docs/proposals/ogc-services.md`.
 *
 * The lifecycle is the tuple set's: scratch, draft, save, immutable versions.
 * The stable entity carries the name, description and path; a version pins
 * one version of each query, and Save writes a new one. The left side lists
 * the five query slots with the roles their reserved names give; selecting
 * one opens its settings on the right. The server checks each query against
 * the rules of its slot, and its 400 is shown under the list.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { Circle, CircleCheck, CircleHelp, CircleX, Info, Map as MapIcon, Play, Plus, TriangleAlert, X } from '@lucide/vue';
// @ts-ignore - Nuxt auto-import
import { useRuntimeConfig } from '#imports';
import SaveBar from './shared/SaveBar.vue';
import FormField from './shared/FormField.vue';
import SectionLabel from './shared/SectionLabel.vue';
import InlineNote from './shared/InlineNote.vue';
import EmptyState from './shared/EmptyState.vue';
import CopyButton from './shared/CopyButton.vue';
import SearchSelect, { type SearchSelectOption } from './shared/SearchSelect.vue';
import DatatypeSelect from './shared/DatatypeSelect.vue';
import InspectorPanel, { type InspectorTab } from './shared/InspectorPanel.vue';
import CodePeek from './shared/CodePeek.vue';
import EntityDetailsPanel from './shared/EntityDetailsPanel.vue';
import { useOgcServicesStore } from '@/composables/useOgcServicesStore';
import { usePanelResize } from '@/composables/usePanelResize';
import { useApiClient, type OgcServiceVersion } from '@/composables/useApiClient';
import { useActiveLibrary } from '@/composables/useActiveLibrary';
import { useScratchRecord } from '@/composables/useScratchRecord';
import { useEntityDraft } from '@/composables/useEntityDraft';
import { useCallableDrafts } from '@/composables/useCallableDrafts';
import { useRecordPane } from '@/composables/useRecordPane';
import { sectionPath } from '@/lib/sectionRoutes';
import {
  OGC_SLOTS,
  SLOT_FIELD,
  SLOT_LABEL,
  SLOT_ROUTE,
  configFromVersion,
  emptyServiceConfig,
  emptySlots,
  ogcMapUrl,
  ogcServiceUrl,
  inputLine,
  outputLine,
  propertiesOf,
  queryablesOf,
  reservedRows,
  roleChips,
  validServicePath,
  versionBody,
  type OgcSlot,
  type QuerySignature,
  type ReservedRow,
  type RoleChip,
  type ServiceConfig,
} from '@/lib/ogcServiceForm';

const FEATURES_DOC = 'https://docs.ogc.org/is/17-069r4/17-069r4.html';

const props = defineProps<{
  ogcServiceId?: string | null;
  scratchId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'scratch-saved', payload: { id: string; name: string; libraryId: string }): void;
  (e: 'ogc-service-deleted'): void;
}>();

const store = useOgcServicesStore();
const recordPane = useRecordPane();
const apiClient = useApiClient();
const draftsStore = useCallableDrafts();
const { activeLibraryId } = useActiveLibrary();
const appConfig = useRuntimeConfig();

const serviceId = ref<string | null>(props.ogcServiceId ?? null);
const serviceName = ref('');
const description = ref('');
const path = ref('');
const config = ref<ServiceConfig>(emptyServiceConfig());
const problems = ref<string[]>([]);
const versions = ref<OgcServiceVersion[]>([]);
const currentVersionId = ref<string | null>(null);
const loadedVersionId = ref<string | null>(null);
const serviceLibraryId = ref<string | null>(null);
const serviceCreatedAt = ref<string | null>(null);
const isSaving = ref(false);
const isDeleting = ref(false);
const saveError = ref<string | null>(null);
const selectedSlot = ref<OgcSlot | null>(null);

/** What is saved: the entity's fields and the current version's settings. */
const saved = reactive({ name: '', description: '', path: '', config: emptyServiceConfig() });

interface OgcServiceBody {
  name?: string;
  description?: string;
  path?: string;
  config?: ServiceConfig;
}

/** JSON with sorted keys, so two values that differ only in key order compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => (
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : entry
  ));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const pathValid = computed(() => validServicePath(path.value));
const apiBaseUrl = computed(() => String(appConfig.public.apiBaseUrl ?? ''));
const serviceUrl = computed(() => ogcServiceUrl(apiBaseUrl.value, path.value || '{path}'));
const mapUrl = computed(() => {
  if (!pathValid.value || !serviceId.value || isScratch.value) return null;
  return ogcMapUrl({
    apiBaseUrl: apiBaseUrl.value,
    appBase: (appConfig.app as { baseURL?: string } | undefined)?.baseURL,
    origin: typeof window === 'undefined' ? '' : window.location.origin,
    mapBundled: appConfig.public.ogcMap === true,
  }, path.value);
});

const { isScratch } = useScratchRecord({
  scratchId: () => props.scratchId ?? null,
  missingMessage: 'That scratch OGC service is not in this browser',
  track: [serviceName, description, path, config],
  hydrate: (record) => {
    const body = (record.body ?? {}) as OgcServiceBody;
    serviceName.value = record.name;
    description.value = body.description ?? '';
    path.value = body.path ?? '';
    config.value = clone(body.config ?? emptyServiceConfig());
    selectedSlot.value = null;
  },
  collect: (record) => ({
    name: serviceName.value || record.name,
    body: { description: description.value, path: path.value, config: clone(config.value) },
  }),
});

const currentVersionNumber = computed(
  () => versions.value.find((version) => version.id === currentVersionId.value)?.version ?? null,
);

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
  storageKey: 'ogcService',
  collapsible: true,
  initialWidthPercent: 50,
});

const activeTab = ref('details');
const inspectorTabs = computed<InspectorTab[]>(() => [
  { id: 'details', label: 'Details' },
  { id: 'query', label: 'Configuration', testid: 'ogc-slot-tab' },
]);

const detailsPanelRef = ref<InstanceType<typeof EntityDetailsPanel> | null>(null);

function promptForNameInDetails() {
  activeTab.value = 'details';
  rightPanelCollapsed.value = false;
  void nextTick(() => detailsPanelRef.value?.focusName());
}

function selectSlot(slot: OgcSlot) {
  selectedSlot.value = slot;
  activeTab.value = 'query';
  rightPanelCollapsed.value = false;
}

const versionOptions = computed(() =>
  [...versions.value]
    .sort((a, b) => b.version - a.version)
    .map((version) => ({
      value: version.id,
      label: String(version.version),
      comment: version.comment ?? null,
      summary: OGC_SLOTS.map((slot) => versionNumberOf(version[SLOT_FIELD[slot]] ?? '')).filter(Boolean).join(' · '),
      dateModified: version.dateModified ?? version.dateCreated ?? null,
    })),
);

const detailsProps = computed(() => ({
  name: serviceName.value,
  description: description.value,
  isScratch: isScratch.value,
  entityId: isScratch.value ? null : (serviceId.value || null),
  entityNoun: 'OGC service',
  showBackend: false,
  showSignature: false,
  versionOptions: versionOptions.value,
  selectedVersion: loadedVersionId.value,
  currentVersion: currentVersionId.value,
  canSetCurrentVersion: !isScratch.value,
  canAnnotateVersions: !isScratch.value && !!serviceId.value,
  editCount: editCount.value,
  draftSavedAt: locallySavedAt.value,
  draftSelected: editCount.value > 0 && canonical(config.value) !== canonical(loadedConfig.value),
  createdAt: isScratch.value ? null : serviceCreatedAt.value,
  canDelete: !isScratch.value && !!serviceId.value,
  deleting: isDeleting.value,
}));

/** The settings of the version the screen was loaded from. */
const loadedConfig = ref<ServiceConfig>(emptyServiceConfig());

function selectVersion(versionId: string) {
  const version = versions.value.find((candidate) => candidate.id === versionId);
  if (!version) return;
  config.value = configFromVersion(version);
  loadedVersionId.value = version.id;
  loadedConfig.value = configFromVersion(version);
  toast.success(`Loaded v${version.version}`);
}

function selectDraft() {
  const draft = openDraft.value?.body as OgcServiceBody | undefined;
  if (!draft) return;
  applyEditorBody(draft);
  loadedVersionId.value = currentVersionId.value;
  loadedConfig.value = clone(saved.config);
}

async function setCurrentVersion(versionId: string) {
  if (!serviceId.value) return;
  try {
    const updated = await store.updateOgcService(serviceId.value, { currentVersion: versionId });
    currentVersionId.value = versionId;
    problems.value = updated.problems;
    const version = versions.value.find((candidate) => candidate.id === versionId);
    if (version) saved.config = configFromVersion(version);
    toast.success(version ? `v${version.version} is now current` : 'Current version updated');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to set the current version');
  }
}

async function annotateVersion({ value, comment }: { value: string; comment: string | null }) {
  const id = serviceId.value;
  const version = versions.value.find((candidate) => candidate.id === value);
  if (!id || !version) return;
  const previous = version.comment ?? null;
  const apply = (next: string | null) => {
    versions.value = versions.value.map((entry) => (entry.id === value ? { ...entry, comment: next } : entry));
  };
  apply(comment);
  try {
    await store.annotateVersion(id, version.version, comment);
  } catch (error) {
    apply(previous);
    console.error('[OgcServiceWorkArea] Failed to save the version note', error);
    toast.error('Failed to save the note');
  }
}

async function copyServiceId() {
  if (!serviceId.value) return;
  try {
    await navigator.clipboard.writeText(serviceId.value);
    toast.success('OGC service ID copied');
  } catch {
    toast.error('Could not copy the ID');
  }
}

/* ------------------------------------------------------------ draft state */

function editorBody(): OgcServiceBody {
  return { name: serviceName.value, description: description.value, path: path.value, config: config.value };
}

function applyEditorBody(body: OgcServiceBody) {
  if (typeof body.name === 'string' && body.name) serviceName.value = body.name;
  if (typeof body.description === 'string') description.value = body.description;
  if (typeof body.path === 'string') path.value = body.path;
  if (body.config) config.value = clone(body.config);
}

const {
  hydrating: hydratingRecord,
  locallySavedAt,
  openDraft,
  editCount,
  notPersisted: draftNotKept,
  removeDraft,
  cancelDraftSave,
  discardDraft: discardEntityDraft,
} = useEntityDraft<OgcServiceBody>({
  section: 'ogcService',
  id: () => serviceId.value,
  enabled: () => !isScratch.value,
  libraryId: () => serviceLibraryId.value || activeLibraryId.value,
  name: () => serviceName.value,
  description: () => description.value,
  editorBody,
  applyBody: applyEditorBody,
  savedBody: () => ({ ...saved }),
  sameBody: (editor, stored) => canonical(editor) === canonical(stored),
  sources: [serviceName, description, path, config],
  resultKind: 'BINDINGS',
});

function discardDraft() {
  discardEntityDraft();
  toast.success('Draft discarded');
}

const entityChanged = computed(() =>
  serviceName.value.trim() !== saved.name
  || description.value.trim() !== saved.description
  || path.value !== saved.path,
);
const configChanged = computed(() => canonical(config.value) !== canonical(saved.config));

const canSave = computed(() => {
  if (!serviceName.value.trim() || !pathValid.value) return false;
  if (isScratch.value || !serviceId.value) return true;
  return entityChanged.value || configChanged.value;
});

/* --------------------------------------------------------------- queries */

interface ListedQuery { id: string; name: string; library: string; currentVersion: string | null; currentVersionNumber: number | null }
interface LoadedQueryVersion { id: string; version: number; queryString: string; queryId: string }

const queries = ref<ListedQuery[]>([]);
const libraryNames = ref<Record<string, string>>({});
const backends = ref<Array<{ id: string; name: string }>>([]);
const versionsByQuery = reactive<Record<string, LoadedQueryVersion[]>>({});
/** Each loaded query version, by its id. */
const versionById = computed(() => {
  const byId = new Map<string, LoadedQueryVersion>();
  for (const list of Object.values(versionsByQuery)) for (const version of list) byId.set(version.id, version);
  return byId;
});
const signatures = reactive<Record<string, QuerySignature>>({});
const signatureError = ref<string | null>(null);

const queryOptions = computed<SearchSelectOption[]>(() =>
  [...queries.value]
    .sort((a, b) => (libraryNames.value[a.library] ?? '').localeCompare(libraryNames.value[b.library] ?? '') || a.name.localeCompare(b.name))
    .map((query) => ({ value: query.id, label: `${query.name} · ${libraryNames.value[query.library] ?? 'Library'}` })),
);

const backendOptions = computed(() => {
  const list = [...backends.value].sort((a, b) => a.name.localeCompare(b.name));
  const current = config.value.backend;
  return current && !list.some((backend) => backend.id === current) ? [...list, { id: current, name: current }] : list;
});

function versionNumberOf(versionId: string): string {
  const version = versionById.value.get(versionId);
  return version ? `v${version.version}` : '';
}

/** The query and version a slot pins, once its versions are loaded. */
function pinnedOf(slot: OgcSlot): { queryId: string; queryName: string; version: number } | null {
  const versionId = config.value[SLOT_FIELD[slot]];
  if (!versionId) return null;
  const version = versionById.value.get(versionId);
  if (!version) return null;
  const query = queries.value.find((candidate) => candidate.id === version.queryId);
  return { queryId: version.queryId, queryName: query?.name ?? version.queryId, version: version.version };
}

/** The query's current version, when it is newer than the one the slot pins. */
function newerOf(slot: OgcSlot): { id: string; version: number } | null {
  const pinned = pinnedOf(slot);
  if (!pinned) return null;
  const query = queries.value.find((candidate) => candidate.id === pinned.queryId);
  if (!query?.currentVersion || query.currentVersionNumber === null || query.currentVersionNumber <= pinned.version) return null;
  return { id: query.currentVersion, version: query.currentVersionNumber };
}

function useNewer(slot: OgcSlot) {
  const newer = newerOf(slot);
  if (newer) config.value[SLOT_FIELD[slot]] = newer.id;
}

function chipsOf(slot: OgcSlot): RoleChip[] {
  const signature = signatures[config.value[SLOT_FIELD[slot]]];
  return signature ? roleChips(slot, signature) : [];
}

function queryLink(slot: OgcSlot) {
  const pinned = pinnedOf(slot);
  if (!pinned) return '';
  return { path: sectionPath({ section: 'queries', id: pinned.queryId }), query: { version: String(pinned.version) } };
}

const selectedPin = computed(() => (selectedSlot.value ? pinnedOf(selectedSlot.value) : null));
const selectedVersions = computed(() =>
  [...(selectedPin.value ? versionsByQuery[selectedPin.value.queryId] ?? [] : [])].sort((a, b) => b.version - a.version),
);
const selectedQueryVersion = computed(() => (selectedSlot.value ? versionById.value.get(config.value[SLOT_FIELD[selectedSlot.value]]) ?? null : null));
function reservedTitle(row: ReservedRow): string {
  const verb = row.direction === 'input' ? 'declare' : 'return';
  if (row.required) return `${row.meaning} The query must ${verb} it.`;
  return `${row.meaning} ${row.ifAbsent ?? `The query may leave it out.`}`;
}
const queryPeek = ref<InstanceType<typeof CodePeek> | null>(null);
function showLine(line: number) {
  void queryPeek.value?.goToLine(line);
}

const reservedGroups = computed(() => {
  const slot = selectedSlot.value;
  const signature = selectedSignature.value;
  if (!slot || !signature) return [];
  const rows = reservedRows(slot, signature, selectedQueryVersion.value?.queryString ?? '');
  return [
    { direction: 'input', label: 'Inputs', rows: rows.filter((row) => row.direction === 'input') },
    { direction: 'output', label: 'Outputs', rows: rows.filter((row) => row.direction === 'output') },
  ].filter((group) => group.rows.length);
});

/** The properties of an items or item query, and the queryables of an items query, with their lines. */
const variableGroups = computed(() => {
  const slot = selectedSlot.value;
  const signature = selectedSignature.value;
  if (!signature || (slot !== 'items' && slot !== 'item')) return [];
  const text = selectedQueryVersion.value?.queryString ?? '';
  const groups = [{
    label: 'Properties',
    title: 'Returned as a property of each feature.',
    rows: propertiesOf(signature).map((name) => ({ name, line: outputLine(text, name) })),
  }];
  if (slot === 'items') {
    groups.push({
      label: 'Queryables',
      title: 'A filter parameter of the items request.',
      rows: queryablesOf(signature).map((name) => ({ name, line: inputLine(text, name) })),
    });
  }
  return groups.filter((group) => group.rows.length);
});

const selectedSignature = computed(() => (selectedSlot.value ? signatures[config.value[SLOT_FIELD[selectedSlot.value]]] ?? null : null));
const itemProperties = computed(() => {
  const items = signatures[config.value.itemsQuery];
  const item = signatures[config.value.itemQuery];
  return [...new Set([...(items ? propertiesOf(items) : []), ...(item ? propertiesOf(item) : [])])];
});

/** Pick a query for a slot: its current version, or none for an empty choice. */
async function chooseQuery(slot: OgcSlot, queryId: string | null) {
  if (!queryId) {
    config.value[SLOT_FIELD[slot]] = '';
    return;
  }
  await ensureQueryVersions(queryId);
  const query = queries.value.find((candidate) => candidate.id === queryId);
  const list = versionsByQuery[queryId] ?? [];
  const version = list.find((candidate) => candidate.id === query?.currentVersion) ?? [...list].sort((a, b) => b.version - a.version)[0];
  if (version) config.value[SLOT_FIELD[slot]] = version.id;
  selectSlot(slot);
}

async function loadChoices() {
  try {
    const [listedQueries, libraries, listedBackends] = await Promise.all([
      apiClient.listQueries(),
      apiClient.listLibraries(),
      apiClient.listBackends(),
    ]);
    queries.value = listedQueries.map((query) => ({
      id: query.id,
      name: query.name,
      library: query.isPartOf.find((id) => libraries.some((library) => library.id === id)) ?? '',
      currentVersion: query.currentVersion ?? null,
      currentVersionNumber: (query as { currentVersionNumber?: number | null }).currentVersionNumber ?? null,
    }));
    libraryNames.value = Object.fromEntries(libraries.map((library) => [library.id, library.name]));
    backends.value = listedBackends.map((backend) => ({ id: backend.id, name: backend.name }));
  } catch (error) {
    console.error('[OgcServiceWorkArea] Could not list the queries and backends', error);
  }
}

async function ensureQueryVersions(queryId: string) {
  if (!queryId || versionsByQuery[queryId]) return;
  try {
    const list = await apiClient.listQueryVersions(queryId);
    versionsByQuery[queryId] = list.map((version) => ({ id: version.id, version: version.version, queryString: version.queryString, queryId }));
  } catch (error) {
    versionsByQuery[queryId] = [];
    console.error('[OgcServiceWorkArea] Could not list the versions of', queryId, error);
  }
}

/** A pinned version's query: from the listing's current versions, else by reading the version. */
async function ensurePinnedVersion(versionId: string) {
  if (!versionId || versionById.value.has(versionId)) return;
  const owner = queries.value.find((query) => query.currentVersion === versionId);
  if (owner) {
    await ensureQueryVersions(owner.id);
    if (versionById.value.has(versionId)) return;
  }
  for (const query of queries.value) {
    await ensureQueryVersions(query.id);
    if (versionById.value.has(versionId)) return;
  }
}

async function ensureSignature(versionId: string) {
  const version = versionById.value.get(versionId);
  if (!version || signatures[versionId]) return;
  try {
    const [inputs, outputs] = await Promise.all([
      apiClient.detectInputs(version.queryString),
      apiClient.detectOutputs(version.queryString),
    ]);
    signatures[versionId] = {
      outputs,
      valuesInputs: inputs.valuesInputs,
      limitParameters: inputs.limitParameters,
      offsetParameters: inputs.offsetParameters,
    };
  } catch (error) {
    signatureError.value = error instanceof Error ? error.message : 'Could not read the query';
  }
}

watch([() => OGC_SLOTS.map((slot) => config.value[SLOT_FIELD[slot]]), queries], async ([pinned]) => {
  signatureError.value = null;
  for (const versionId of pinned) {
    if (!versionId) continue;
    await ensurePinnedVersion(versionId);
    await ensureSignature(versionId);
  }
}, { immediate: true });

/** The choices, with the stored value kept even when the query no longer has it. */
function withCurrent(options: readonly string[], current: string): string[] {
  return current && !options.includes(current) ? [...options, current] : [...options];
}

function addTerm() {
  config.value.jsonLdContext.push({ property: '', iri: '', kind: 'literal', datatype: '', language: '' });
}

/* ------------------------------------------------------- running a slot */

const RUN_INPUTS = ['collectionId', 'featureId'] as const;
const RUN_ROWS_SHOWN = 50;

const runValues = reactive<Record<string, string>>({ collectionId: '', featureId: '' });
const runResult = ref<{ vars: string[]; rows: Array<Record<string, string>>; at: Date; ms: number | null } | null>(null);
const runError = ref<string | null>(null);
const isRunning = ref(false);
const knownCollectionIds = ref<string[]>([]);

/** The reserved inputs that the selected query declares with VALUES. */
const runInputs = computed(() => {
  const declared = new Set((selectedSignature.value?.valuesInputs ?? []).flat());
  if (!selectedSlot.value || selectedSlot.value === 'collections') return [];
  return RUN_INPUTS.filter((name) => declared.has(name));
});

const canRun = computed(() =>
  Boolean(selectedQueryVersion.value && config.value.backend && !isRunning.value)
  && runInputs.value.every((name) => runValues[name]?.trim()),
);

const runMeta = computed(() => {
  const result = runResult.value;
  if (!result) return '';
  const time = result.at.toLocaleTimeString();
  return result.ms == null ? time : `${time} · ${Math.round(result.ms)} ms`;
});

watch([selectedSlot, () => selectedQueryVersion.value?.id], () => {
  runResult.value = null;
  runError.value = null;
});

async function runSlot() {
  const version = selectedQueryVersion.value;
  const signature = selectedSignature.value;
  if (!version || !canRun.value) return;
  isRunning.value = true;
  runError.value = null;
  try {
    const response = await apiClient.executeTarget({
      targetId: version.id,
      backendId: config.value.backend,
      arguments: runInputs.value.map((name) => ({
        head: { vars: [name] },
        results: { bindings: [{ [name]: { type: 'literal' as const, value: runValues[name]!.trim() } }] },
      })),
      limits: (signature?.limitParameters ?? []).map((name) => ({ name, value: config.value.pageSize })),
      offsets: (signature?.offsetParameters ?? []).map((name) => ({ name, value: 0 })),
    });
    const body = JSON.parse(response.body) as { head?: { vars?: string[] }; results?: { bindings?: Array<Record<string, { value: string }>> } };
    const vars = body.head?.vars ?? [];
    const rows = (body.results?.bindings ?? []).map((binding) =>
      Object.fromEntries(Object.entries(binding).map(([name, term]) => [name, term.value])),
    );
    runResult.value = {
      vars,
      rows,
      at: new Date(),
      ms: response.timing?.breakdown?.serverTotalMs ?? response.timing?.breakdown?.clientTotalMs ?? null,
    };
    if (vars.includes('collectionId')) {
      const ids = rows.map((row) => row.collectionId).filter((id): id is string => Boolean(id));
      knownCollectionIds.value = [...new Set([...knownCollectionIds.value, ...ids])];
    }
  } catch (error) {
    runResult.value = null;
    runError.value = error instanceof Error ? error.message : 'The query could not run.';
  } finally {
    isRunning.value = false;
  }
}

/* -------------------------------------------------------------- lifecycle */

async function save() {
  if (!canSave.value) return;
  const libraryId = serviceLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    toast.error('Choose a library first.');
    return;
  }
  const writeVersion = configChanged.value || (isScratch.value && emptySlots(config.value).length === 0);
  if (configChanged.value) {
    const empty = emptySlots(config.value);
    if (empty.length || !config.value.backend) {
      saveError.value = `Choose ${[...empty.map((label) => `the ${label.toLowerCase()} query`), ...(config.value.backend ? [] : ['a backend'])].join(', ')}.`;
      return;
    }
  }
  isSaving.value = true;
  saveError.value = null;
  const wasScratch = isScratch.value;
  try {
    if (!serviceId.value) {
      const created = await store.createOgcService({
        name: serviceName.value.trim(),
        description: description.value.trim() || null,
        path: path.value,
        isPartOf: [libraryId],
      });
      serviceId.value = created.id;
      serviceLibraryId.value = libraryId;
    } else if (entityChanged.value) {
      await store.updateOgcService(serviceId.value, {
        name: serviceName.value.trim(),
        description: description.value.trim() || null,
        path: path.value,
      });
    }
    saved.name = serviceName.value.trim();
    saved.description = description.value.trim();
    saved.path = path.value;

    let version: OgcServiceVersion | null = null;
    if (writeVersion) {
      version = await store.createVersion(serviceId.value!, versionBody(config.value));
      currentVersionId.value = version.id;
      loadedVersionId.value = version.id;
      saved.config = clone(config.value);
      loadedConfig.value = clone(config.value);
    }

    const id = serviceId.value!;
    const [entity, list] = await Promise.all([store.getOgcService(id), store.loadVersions(id)]);
    problems.value = entity.problems;
    versions.value = list;
    cancelDraftSave();
    removeDraft();
    toast.success(version ? `Saved v${version.version}` : 'Saved');

    if (wasScratch) {
      if (props.scratchId) draftsStore.remove(props.scratchId);
      emit('scratch-saved', { id, name: saved.name, libraryId });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save the OGC service';
    saveError.value = message;
    toast.error(message);
  } finally {
    isSaving.value = false;
  }
}

async function removeService() {
  if (!serviceId.value) return;
  isDeleting.value = true;
  try {
    await store.deleteOgcService(serviceId.value);
    removeDraft();
    emit('ogc-service-deleted');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to delete the OGC service');
  } finally {
    isDeleting.value = false;
  }
}

let loadSequence = 0;

function clearRecord() {
  serviceLibraryId.value = null;
  serviceCreatedAt.value = null;
  loadedVersionId.value = null;
  loadedConfig.value = emptyServiceConfig();
  problems.value = [];
  versions.value = [];
  currentVersionId.value = null;
  saved.name = '';
  saved.description = '';
  saved.path = '';
  saved.config = emptyServiceConfig();
  selectedSlot.value = null;
  runResult.value = null;
  runError.value = null;
  knownCollectionIds.value = [];
}

async function load(id: string) {
  const sequence = ++loadSequence;
  hydratingRecord.value = true;
  try {
    const [service, serviceVersions] = await Promise.all([
      store.getOgcService(id),
      store.loadVersions(id).catch((error: unknown) => {
        console.error('[OgcServiceWorkArea] Could not read the versions of', id, error);
        return [] as OgcServiceVersion[];
      }),
    ]);
    if (sequence !== loadSequence) return;

    serviceName.value = service.name;
    description.value = service.description ?? '';
    path.value = service.path;
    problems.value = service.problems;
    currentVersionId.value = service.currentVersion ?? null;
    serviceCreatedAt.value = service.dateCreated ?? null;
    serviceLibraryId.value = service.isPartOf[0] ?? null;
    versions.value = serviceVersions;

    const current = serviceVersions.find((version) => version.id === service.currentVersion) ?? serviceVersions.at(-1);
    saved.name = service.name;
    saved.description = service.description ?? '';
    saved.path = service.path;
    saved.config = configFromVersion(current);
    loadedVersionId.value = current?.id ?? null;
    loadedConfig.value = clone(saved.config);

    const draft = openDraft.value?.body as OgcServiceBody | undefined;
    config.value = clone(draft?.config ?? saved.config);
    if (draft) applyEditorBody(draft);
    selectedSlot.value = null;
  } catch (error) {
    if (sequence === loadSequence) {
      clearRecord();
      serviceName.value = '';
      description.value = '';
      path.value = '';
      config.value = emptyServiceConfig();
    }
    toast.error(error instanceof Error ? error.message : 'Failed to load the OGC service');
  } finally {
    await Promise.resolve();
    if (sequence === loadSequence) hydratingRecord.value = false;
  }
}

onMounted(() => {
  void loadChoices();
  const id = props.ogcServiceId;
  if (id) void recordPane.track(id, load(id));
});

watch(
  () => props.ogcServiceId,
  (next) => {
    cancelDraftSave();
    serviceId.value = next ?? null;
    saveError.value = null;
    if (next) {
      void recordPane.track(next, load(next));
      return;
    }
    recordPane.cancel();
    loadSequence += 1;
    clearRecord();
  },
);
</script>

<style scoped>
.ogc-service-work-area {
  position: relative;
  display: flex;
  height: 100%;
  background: var(--surface-raised);
}

.left-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  background: var(--surface);
  overflow: hidden;
  transition: width 0.3s ease;
  will-change: width;
}

.left-panel.resizing {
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
  background: var(--gray-600);
  pointer-events: none;
}

.vertical-resizer:hover .resizer-handle {
  background: var(--surface);
}

.body {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: var(--space-7);
  padding: var(--space-5);
  overflow-y: auto;
}

.group {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.group-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.add-button {
  margin-left: auto;
}

.help-link {
  display: inline-flex;
  color: var(--ink-muted);
}

.help-link:hover {
  color: var(--action);
}

.service-fields,
.field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-4);
}

.path-input {
  width: var(--grid-6);
}

.url-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.url-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: var(--text-body);
  text-overflow: ellipsis;
  white-space: nowrap;
}

a.url-text:hover {
  color: var(--action);
  text-decoration: underline;
}

.url-text--pending {
  color: var(--ink-muted);
}

.map-link {
  text-decoration: none;
}

.control {
  box-sizing: border-box;
  width: 100%;
  height: var(--control-h-sm);
  padding: 0 var(--space-4);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: var(--text-label);
}

.control:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring);
  outline-offset: -1px;
}

.control:disabled {
  opacity: 0.6;
}

.control-mono {
  font-family: var(--font-mono);
}

.control-invalid {
  border-color: var(--danger);
}

.problems {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-4) var(--space-5);
  list-style: none;
  border: 1px solid var(--warning-border);
  border-radius: var(--radius-panel);
  background: var(--warning-surface);
  color: var(--warning-ink);
  font-size: var(--text-body);
}

.problem {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.problem-icon {
  margin-top: var(--space-1);
  color: var(--warning);
}


.query-link {
  color: var(--action);
  text-decoration: none;
}

.query-link:hover {
  text-decoration: underline;
}

.editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  padding: var(--space-5);
  overflow-y: auto;
}


.editor-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.field-row > * {
  flex: 1 1 var(--grid-4);
}

.field-row > .field-number {
  flex: 0 1 var(--grid-3);
}

.rows {
  display: grid;
  align-items: center;
  gap: var(--space-3);
}

.rows--terms {
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) var(--grid-4) minmax(0, 1fr) var(--control-h-sm);
}

.row-head {
  color: var(--ink-muted);
  font-size: var(--text-label);
  font-weight: var(--weight-medium);
}
.slots {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
}

.slot {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
  font-size: var(--text-body);
}

.slot:last-child {
  border-bottom: none;
}

.slot:hover {
  background: var(--surface-subtle);
}

.slot.selected {
  background: var(--action-surface, var(--surface-subtle));
}

.slot:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring);
  outline-offset: -2px;
}

.slot-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.slot-label {
  flex: 0 0 var(--grid-3);
  color: var(--ink);
  font-weight: var(--weight-medium);
}

.slot-picker {
  flex: 1;
  min-width: 0;
}

.version-pill {
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: var(--text-label);
}

.newer-icon {
  display: inline-flex;
  color: var(--action);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.chip {
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-pill, 999px);
  background: var(--surface);
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: var(--text-label);
  line-height: 1.6;
}

.chip--missing {
  border-color: var(--danger);
  color: var(--danger);
}




.mono {
  font-family: var(--font-mono);
}

.run-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3) var(--space-4);
}

.run-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-size: var(--text-label);
  color: var(--ink-muted);
}

.run-meta {
  color: var(--ink-muted);
  font-size: var(--text-label);
}

.live-scroll {
  max-height: 24rem;
  overflow: auto;
}

.live-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-body);
}

.live-table th,
.live-table td {
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
}

.live-table th {
  white-space: nowrap;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-weight: var(--weight-medium);
}

.live-table td {
  max-width: 18rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.name-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--space-5);
  align-items: start;
}

.reserved {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.reserved-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  font-size: var(--text-body);
}

.reserved-row--optional {
  color: var(--ink-muted);
}

.reserved-row--absent {
  color: var(--ink-subtle, var(--ink-muted));
}

.reserved-row--required .mono {
  font-weight: var(--weight-semibold);
}

.reserved-row--optional .reserved-icon--present {
  color: var(--ink-muted);
}

.reserved-icon {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.reserved-icon--present {
  color: var(--success);
}

.reserved-icon--missing {
  color: var(--danger);
}

.line-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--action);
  font-family: var(--font-mono);
  font-size: var(--text-label);
  cursor: pointer;
}

.line-link:hover {
  text-decoration: underline;
}
</style>
