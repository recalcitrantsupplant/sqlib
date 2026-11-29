<template>
  <div class="query-work-area" ref="workAreaRef">
    <div class="left-panel" :class="{ 'resizing': isResizing }" :style="{ width: rightPanelCollapsed ? 'calc(100% - 48px)' : leftPanelWidth + '%' }">
      <!--
        There is no metadata panel above the editor any more. Identity, versions
        and signature are the Details tab on the right, and having them in two
        places meant two sources of truth for the same five fields — one of
        which silently discarded edits (see `persistIdentity` below).
        What the panel uniquely carried has moved: its banners to the editor
        overlay, its Edit and Delete to the save bar's ⋮ menu.
      -->
      <SaveBar
        :title="queryName"
        :is-scratch="isScratch"
        :pin-id="queryId"
        :current-version-number="currentVersionNumberForDisplay"
        :environment="environmentPill"
        :edit-count="editCount"
        :draft-not-kept="draftNotKept"
        :saving="isSavingVersion"
        :can-save="canSave"
        :needs-name="needsName"
        :show-format="false"
        :show-diff="false"
        :show-edit="false"
        :show-more="false"
        @save="save"
        @needs-name="promptForNameInDetails"
        @discard="discardDraft"
      >
        <template #share>
          <ShareLinkMenu :parts="shareParts" :disabled="!queryCode.trim()" @copy="copyShareLink" />
        </template>
      </SaveBar>

      <!--
        The run, as one sentence (design 3b). "Run with these arguments against
        this backend as this format" is one decision, so it is one row with Run
        at its head — and beyond the rule is what that decision can be kept as,
        because a test or a benchmark made here *is* this recipe.
      -->
      <ExpandRunStrip>
        <RunBar
          :run-label="runLabel"
          :running="isExecuting"
          :run-disabled="!queryCode.trim() || !selectedBackend"
          :run-title="!queryCode.trim() ? 'Write a query first' : !selectedBackend ? 'Choose a backend to run against' : 'Run this query'"
          :inputs="runInputs"
          :backend="{ value: selectedBackend, options: backendOptions, loading: backendsLoading, title: 'The store this query runs against' }"
          :format="{ value: selectedMediaType, options: mediaTypeOptions, groups: mediaTypeChoiceGroups, title: 'The format the results come back in' }"
          :create-targets="['benchmark', 'test']"
          :create-disabled-reason="createDisabledReason"
          :creating="creatingFromRecipe"
          recipe-noun="arguments"
          @run="() => executeQuery()"
          @pick="showArgumentsTab"
          @update:backend="pickRunBackend"
          @update:format="(value) => (selectedMediaType = value)"
          @create="createFromRecipe"
        >
          <!--
            While the editor is popped out this row is the only one over the
            code, so the document's own controls come up into it — there is
            room, and a second row holding three buttons is a row spent on
            nothing. On the page they stay in the editor's header, beside the
            control that enlarges it.
          -->
          <template #reading>
            <GraphReadingClause
              :dataset="graphDataset"
              :backend-id="selectedBackend || null"
              :backend-name="selectedBackendRecord?.name"
              :policed="Boolean(selectedBackendRecord?.graphPolicyQueryVersion)"
              :update-graphs="updateGraphs"
              :asking-empty="askingEmptyRun"
              @run-anyway="() => executeQuery({ allowEmptyDataset: true })"
              @dismiss-empty="askingEmptyRun = false"
            />
          </template>
          <template #trailing>
            <QueryDocumentActions
              v-if="editorExpanded"
              :code="queryCode"
              :can-diff="!isScratch"
              :diff-title="diffButtonTitle"
              :diff-active="showDiff"
              @format="formatQueryCode"
              @diff="handleDiffToggle"
              @update:code="(value) => (queryCode = value)"
            />
          </template>
        </RunBar>
      </ExpandRunStrip>

      <!--
        `isNewEntity` means "unsaved, so it cannot be run" — the assumption that
        predates the draft model. A scratch query breaks it: running an unsaved
        body is the entire point of one, and the direct-execution path has
        always been able to. Validation errors do not block it either, for the
        same reason the playground never blocked them: run it, break it, throw
        it away.
      -->
      <!--
        The editor pops out over the page, with the run strip along with it.
        Reading a hundred lines of SPARQL through a half-width column is the
        problem it solves, and a pop-out you cannot run from would only be
        half of the answer.
      -->
      <ExpandableEditor
        id="query-editor"
        title="Query Editor"
        testid="query-editor-expand"
        :layer-open="showDiff"
        @update:expanded="handleExpandedChange"
      >
        <template #layer>
          <QueryDiffPane
            :version-options="versionOptions"
            :has-draft-edits="hasDraftEdits"
            :left-version="diffLeftVersion"
            :right-version="diffRightVersion"
            :left-query="diffLeftQuery"
            :right-query="diffRightQuery"
            :left-label="diffLeftLabel"
            :right-label="diffRightLabel"
            @update-left-version="updateDiffLeftVersion"
            @update-right-version="updateDiffRightVersion"
            @swap-versions="swapDiffVersions"
            @close="showDiff = false"
          />
        </template>

        <template #default="{ expanded: editorExpanded, toggle: expandEditor }">
          <SparqlEditorPanel
            editor-title="Query Editor"
            expandable
            :expanded="editorExpanded"
            :sparql-code="queryCode"
            :selected-version="selectedVersion"
            :version-id="selectedVersion"
            :version-options="versionOptions"
            :is-new-entity="isNewQuery && !isScratch"
            :allow-execute-on-validation-error="isScratch"
            :is-saving="isSaving"
            :is-loading="queryLoading"
            :editor-overlay-active="editorOverlayActive"
            :editor-overlay-message="editorOverlayMessage"
            :extensions="extensions"
            :show-execution-row="true"
            :selected-backend="selectedBackend"
            :backend-options="backendOptions"
            :selected-media-type="selectedMediaType"
            :backends-loading="backendsLoading"
            :validation-state="validationState"
            :validation-error="validationError"
            :query-type="formatQueryType"
            :detected-outputs="detectedOutputs"
            :argument-set-options="argumentSetOptions"
            :selected-argument-set-id="argumentSetsComposable.selectedSetId.value"
            :argument-set-loading="argumentSetLoading"
            :is-dirty="isDirty"
            :show-diff-button="!isScratch"
            :prefix-source="prefixSource"
            :document-key="editorDocumentKey"
            :diff-active="showDiff"
            chrome="minimal"
            :show-query-outputs="false"
            :hide-save-buttons="true"
            :hide-version-selector="true"
            @update:sparql-code="applyEditedQueryCode"
            @update:selected-version="(value) => selectedVersion = value"
            @update:selected-backend="pickRunBackend"
            @update:selected-media-type="(value) => selectedMediaType = value"
            @update:selected-argument-set-id="(value) => argumentSetsComposable.selectSet(value)"
            @request-code-dialog="activeResultsTab = 'code'"
            @request-expand="expandEditor"
            @request-format="formatQueryCode"
            @save-new-version="saveNewVersion"
            @execute="executeQuery"
            @copy-version-id="copyQueryVersionId"
            @toggle-diff="handleDiffToggle"
          >
            <!--
              The document's own controls, in its header rather than in the
              save bar: they rewrite the text below them, while the save bar is
              about the query and its versions. Popped out, the same strip
              moves up into the run row — see `QueryDocumentActions`.
            -->
            <template #header-actions>
              <QueryDocumentActions
                :code="queryCode"
                :can-diff="!isScratch"
                :diff-title="diffButtonTitle"
                :diff-active="showDiff"
                @format="formatQueryCode"
                @diff="handleDiffToggle"
                @update:code="(value) => (queryCode = value)"
              />
            </template>

            <template #footer>
              <QueryEditorFooter
                :validation-state="validationState"
                :query-type-label="queryTypeLabel"
                :sparql-code="queryCode"
              />
            </template>
          </SparqlEditorPanel>
        </template>
      </ExpandableEditor>

    </div>

    <div
      class="vertical-resizer"
      :class="{ 'hidden': rightPanelCollapsed }"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the results panel"
      title="Drag to resize · double-click to reset"
      @mousedown="startVerticalResize"
      @dblclick="resetPanelWidth"
    >
      <div class="resizer-handle"></div>
    </div>

    <div class="right-panel" :class="{ 'collapsed': rightPanelCollapsed }">
      <QueryResultsPanel
        ref="queryResultsPanelRef"
        v-model:active-tab="activeResultsTab"
        v-model:collapsed="rightPanelCollapsed"
        :result="executionResult"
        :results-prefix-source="resultsPrefixSource"
        :results-overlay-active="resultsOverlayActive"
        :results-overlay-message="resultsOverlayMessage"
        :arguments-overlay-active="argumentsOverlayActive"
        :arguments-overlay-message="argumentsOverlayMessage"
        :is-new-query="isNewQuery"
        :query-loading="queryLoading"
        :detected-inputs="detectedInputs"
        :detected-outputs="detectedOutputs"
        :query-id="queryId"
        :query-text="queryCode"
        :argument-sets-composable="argumentSetsComposable"
        :details="detailsProps"
        :slot-policies="slotPolicyRows"
        @update:slot-policy="setSlotPolicy"
        @request-focus="handleFocusRequest"
        @update:details-name="(value) => queryName = value"
        @update:details-description="(value) => queryDescription = value"
        @update:details-backend="handleDetailsBackendChange"
        @select-version="showVersionBody"
        @set-current-version="setCurrentVersion"
        @select-draft="restoreDraftBody"
        @compare-version="compareVersionWithCurrent"
        @annotate-version="annotateVersion"
        @copy-id="copyQueryId"
        @delete-query="confirmDeleteQuery"
        @open-test="(testId) => emit('open-entity', { type: 'test', id: testId })"
      />
    </div>

    <!-- Results Focus Mode Overlay -->
    <div v-if="showResultsFocus" class="focus-overlay" data-testid="results-focus" @click.self="showResultsFocus = false">
      <div class="focus-container">
        <PanelHeader title="Query Results" size="lg" sunken>
          <template #actions>
            <button class="btn-icon" title="Close Focus Mode" @click="showResultsFocus = false">
              <X :size="20" />
            </button>
          </template>
        </PanelHeader>
        <div class="focus-content">
          <QueryResultsViewer
            :results="executionResult?.structured ?? null"
            :raw-content="executionResult?.rawContent ?? null"
            :content-type="executionResult?.contentType ?? null"
            :timing="executionResult?.timing ?? undefined"
            :executed-at="executedAtFocus"
            :backend-name="executionResult?.backendName ?? null"
            :prefix-source="resultsPrefixSource"
          />
        </div>
      </div>
    </div>

    <!-- Arguments Focus Mode Overlay -->
    <div v-if="showArgumentsFocus" class="focus-overlay" @click.self="showArgumentsFocus = false">
      <div class="focus-container">
        <PanelHeader title="Query Arguments" size="lg" sunken>
          <template #actions>
            <button class="btn-icon" title="Close Focus Mode" @click="showArgumentsFocus = false">
              <X :size="20" />
            </button>
          </template>
        </PanelHeader>
        <div class="focus-content">
          <div class="arguments-content-focus">
            <!-- Detected Outputs Section -->
            <div v-if="hasDetectedOutputs" class="outputs-section">
              <div class="outputs-header">
                <SectionLabel size="md">Query outputs</SectionLabel>
                <span class="outputs-count">{{ detectedOutputs.length }}</span>
              </div>
              <div class="outputs-list">
                <span v-for="output in detectedOutputs" :key="output" class="output-badge">
                  {{ output }}
                </span>
              </div>
            </div>

            <!-- Limit Parameters -->
            <div v-for="(param, index) in detectedInputs?.limitParameters" :key="`limit-${index}`" class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Limit</SectionLabel>
                <span class="argument-group-type">LimitParameter</span>
              </div>
              <div class="argument-tuple-row">
                <input
                  type="number"
                  class="argument-input"
                  :placeholder="`e.g., 100`"
                />
              </div>
            </div>

            <!-- Offset Parameters -->
            <div v-for="(param, index) in detectedInputs?.offsetParameters" :key="`offset-${index}`" class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Offset</SectionLabel>
                <span class="argument-group-type">OffsetParameter</span>
              </div>
              <div class="argument-tuple-row">
                <input
                  type="number"
                  class="argument-input"
                  :placeholder="`e.g., 0`"
                />
              </div>
            </div>

            <!-- VALUES Input Tuples -->
            <div v-for="(tuple, tupleIndex) in detectedInputs?.valuesInputs" :key="`tuple-${tupleIndex}`" class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Input Tuple {{ tupleIndex + 1 }}</SectionLabel>
                <span class="argument-group-type">QueryInputTuple</span>
              </div>
              <div class="tuple-variables-header">
                <span v-for="variable in tuple" :key="variable" class="tuple-var-label">
                  {{ variable }}
                </span>
              </div>
              <div class="argument-tuple-row">
                <input
                  v-for="variable in tuple"
                  :key="variable"
                  type="text"
                  class="argument-input"
                  :placeholder="`Value for ${variable}`"
                />
              </div>
            </div>

            <!-- Empty State -->
            <div v-if="!hasDetectedArguments && !hasDetectedOutputs" class="arguments-empty">
              <span class="arguments-empty-icon">📭</span>
              <span>No arguments detected in query</span>
            </div>

            <!--
            MOCK DATA PRESERVED FOR REFERENCE:

            Limit Parameter:
            <div class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Limit</SectionLabel>
                <span class="argument-group-type">LimitParameter</span>
              </div>
              <div class="argument-tuple-row">
                <input type="number" class="argument-input" placeholder="e.g., 100" value="100" />
                <button class="btn-tuple-action" title="Remove"><X :size="14" /></button>
              </div>
            </div>

            Offset Parameter:
            <div class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Offset</SectionLabel>
                <span class="argument-group-type">OffsetParameter</span>
              </div>
              <div class="argument-tuple-row">
                <input type="number" class="argument-input" placeholder="e.g., 0" value="0" />
                <button class="btn-tuple-action" title="Remove"><X :size="14" /></button>
              </div>
            </div>

            Input Tuple: Two Variables:
            <div class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Input Tuple</SectionLabel>
                <span class="argument-group-type">QueryInputTuple</span>
                <button class="btn-add-tuple-row" title="Add Row"><Plus :size="14" />Add Row</button>
              </div>
              <div class="tuple-variables-header">
                <span class="tuple-var-label">?country<span class="var-nodekind-badge">IRI</span></span>
                <span class="tuple-var-label">?population<span class="var-nodekind-badge var-literal">Literal</span><span class="var-datatype-badge">xsd:integer</span></span>
              </div>
              <div class="argument-tuple-row">
                <input type="text" class="argument-input" placeholder="Country value" value="wd:Q30" />
                <input type="text" class="argument-input" placeholder="Population value" value="331000000" />
                <button class="btn-tuple-action" title="Remove Row"><X :size="14" /></button>
              </div>
              <div class="argument-tuple-row">
                <input type="text" class="argument-input" placeholder="Country value" value="wd:Q145" />
                <input type="text" class="argument-input" placeholder="Population value" value="67000000" />
                <button class="btn-tuple-action" title="Remove Row"><X :size="14" /></button>
              </div>
            </div>

            Input Tuple: Single Variable:
            <div class="argument-group">
              <div class="argument-group-header">
                <SectionLabel as="span" size="md" class="argument-group-label">Input Tuple</SectionLabel>
                <span class="argument-group-type">QueryInputTuple</span>
                <button class="btn-add-tuple-row" title="Add Row"><Plus :size="14" />Add Row</button>
              </div>
              <div class="tuple-variables-header">
                <span class="tuple-var-label">?language<span class="var-nodekind-badge var-literal">Literal</span></span>
              </div>
              <div class="argument-tuple-row">
                <input type="text" class="argument-input" placeholder="Language value" value="en" />
                <button class="btn-tuple-action" title="Remove Row"><X :size="14" /></button>
              </div>
              <div class="argument-tuple-row">
                <input type="text" class="argument-input" placeholder="Language value" value="es" />
                <button class="btn-tuple-action" title="Remove Row"><X :size="14" /></button>
              </div>
            </div>
            -->
          </div>
        </div>
      </div>
    </div>

    <AlertDialog v-model:open="defaultBackendConfirmOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Change this query’s default backend?</AlertDialogTitle>
          <AlertDialogDescription>
            “{{ queryName || 'Untitled query' }}” currently defaults to
            {{ backendLabel(toStoredBackend(defaultBackend)) }}. It will default to
            {{ backendLabel(pendingDefaultBackend) }} instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep {{ backendLabel(toStoredBackend(defaultBackend)) }}</AlertDialogCancel>
          <AlertDialogAction data-testid="confirm-default-backend" @click="confirmDefaultBackendChange">
            Change default
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>


    <!--
      There is no Edit-details dialog any more. Every field it carried — name,
      description, default backend and which version is current — is a control
      on the Details tab now, and each saves on its own; a dialog editing the
      same four is a second copy that can disagree with the first.
    -->
  </div>
</template>

<script setup lang="ts">
import { ref, computed, shallowRef, nextTick, onMounted, onUnmounted, watch } from 'vue';
import { X } from '@lucide/vue';
import { formatCode, languageExtensionsFor } from '@/lib/codeLanguage';
import { useCommentKeymap } from '@/composables/useCommentKeymap';
import { useEditorKeymaps } from '@/composables/useEditorKeymaps';
import { useExecuteKeymap } from '@/composables/useExecuteKeymap';
import { EPHEMERAL_BACKEND_ID, EPHEMERAL_BACKEND_LABEL } from '@sparql-query-lib/types';
import RunBar from './shared/RunBar.vue';
import type { CreateTarget, RunBarPick } from '../lib/runBar';
import { useBenchmarksStore } from '../composables/useBenchmarksStore';
import { NO_ARGUMENTS_IRI, emptySettings } from '../lib/benchmarkPlan';
import type { Query as ApiQuery, Backend as ApiBackend, QueryCreateInput } from '@sparql-query-lib/contracts';
import QueryResultsViewer from './QueryResultsViewer.vue';
import SparqlEditorPanel from './shared/SparqlEditorPanel.vue';
import ExpandableEditor from './shared/ExpandableEditor.vue';
import QueryDocumentActions from './query-work-area/QueryDocumentActions.vue';
import ExpandRunStrip from './shared/ExpandRunStrip.vue';
import { useEditorExpand } from '../composables/useEditorExpand';
import { useEditorAsPrefixTarget } from '../composables/usePrefixTarget';
import QueryResultsPanel from './query-work-area/QueryResultsPanel.vue';
import GraphReadingClause from './query-work-area/GraphReadingClause.vue';
import { updateGraphsState, type UpdateGraphsState } from '@/lib/updateGraphs';
import { refDebounced } from '@vueuse/core';
import { datasetSummary, useGraphDataset } from '@/lib/graphDataset';
import { QUERY_INSPECTOR_TABS, type QueryExecutionResultPayload, type QueryInspectorTab } from '@/types/execution';
import { forgetLastRun, loadLastRun, runCacheKey, saveLastRun } from '@/lib/lastRunCache';
import QueryDiffPane from './query-work-area/QueryDiffPane.vue';
import SaveBar from './shared/SaveBar.vue';
import ShareLinkMenu, { type ShareLinkChoice, type ShareLinkParts } from './shared/ShareLinkMenu.vue';
import PanelHeader from './shared/PanelHeader.vue';
import SectionLabel from './shared/SectionLabel.vue';
import { useCommand } from '../composables/useCommandRegistry';
import { usePageTools, useScreenReport } from '../composables/usePageTools';
import { editorTools } from '../lib/webmcp/editorTools';
import { PageToolError } from '../lib/webmcp/pageTools';
import { boundedText, summarizeResult } from '../lib/webmcp/results';
import { tupleSignature } from '../lib/argumentSignature';
import QueryEditorFooter from './query-work-area/QueryEditorFooter.vue';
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
import { toast } from 'vue-sonner';
import { useQueriesStore } from '../composables/useQueriesStore';
import { useBackendsStore } from '../composables/useBackendsStore';
import { useApiClient } from '../composables/useApiClient';
import { useEnvironmentVersions } from '../composables/useActiveEnvironment';
import { UPDATE_RESULT_MEDIA_TYPE, getAllMediaTypeOptions, getMediaTypeChoiceGroups } from '@/lib/mediaTypes';
import { OUTPUT_MEDIA_TYPES, QueryTypeIri, isGraphQueryType, isResultSetQueryType, isUpdateQueryType, getQueryTypeKeyFromIri } from '@sparql-query-lib/types';
import { usePanelResize } from '../composables/usePanelResize';
import { useQueryValidation } from '../composables/useQueryValidation';
import { useQueryExecution } from '../composables/useQueryExecution';
import { useQueryVersions } from '../composables/useQueryVersions';
import { useQueryMetadata } from '../composables/useQueryMetadata';
import { useArgumentSets } from '@/composables/useArgumentSets';
import { useBrowserDefaults } from '@/composables/useBrowserDefaults';
import { useQueryDirtyState } from '../composables/useQueryDirtyState';
import { useCallableDrafts } from '../composables/useCallableDrafts';
import { useEntityDraft } from '../composables/useEntityDraft';
import { useArgumentSetDrafts } from '../composables/useArgumentSetDrafts';
import { useActiveLibrary } from '../composables/useActiveLibrary';
import { useLibrariesStore } from '../composables/useLibrariesStore';
import { getLastBackend, queryDefaultSource, resolveQueryBackend, setLastBackend } from '@/lib/backendDefaults';
import { useRememberedTab } from '@/lib/inspectorTabs';
import { backendDisplayName } from '@/lib/backendLabels';
import { useScratchRecord } from '../composables/useScratchRecord';
import { useEditorDocumentKey } from '../composables/useEditorDocumentKey';
import { rdfSyntaxHighlighting } from '../lib/codemirrorHighlight';
import { prefixSourceToken } from '@/lib/prefixSources';
import type { SharePayload, ShareRequest } from '@/lib/shareLink';
import { isBrowserBackendId, useBrowserBackends } from '@/composables/useBrowserBackends';
import type { ArgumentRow, ArgumentScalarBinding, ArgumentTupleBinding } from '@/types/argument-sets';
import type { QueryTypeValue } from '@sparql-query-lib/types';
import type { InputPolicyInput } from '@sparql-query-lib/contracts';
import { slotKey, slotPoliciesFromExpanded, type WhenEmptyMode } from '@/lib/slotPolicies';
import { useRecordPane } from '@/composables/useRecordPane';

/** Tells the workspace when the open record has loaded, so it can lift its placeholder. */
const recordPane = useRecordPane();

interface QueryCreationRequest {
  id: number;
  libraryId: string;
  libraryName: string;
}

interface QueryCreatedPayload {
  id: string;
  name: string;
  libraryId: string;
  libraryName: string;
}

const props = defineProps<{
  creationRequest: QueryCreationRequest | null;
  queryId: string | null;
  /**
   * The scratch record this work area is editing, if any. A scratch query has
   * no server identity at all — no id, no versions — so it is a source of
   * content, not a thing to fetch (nav doc §1).
   */
  scratchId?: string | null;
  versionNumber?: number | null;
  /**
   * An argument set to open with, from `?argumentSet=`.
   *
   * How "Run with…" on an argument set's Fits list arrives. The page owns the
   * route, so it reads the param and hands it down rather than this component
   * reaching for router state it otherwise has no use for.
   */
  preselectArgumentSetId?: string | null;
  /**
   * Argument values a share link carried (`lib/shareLink.ts`). They open as a
   * new scratch argument set, once; the page clears the prop on
   * `shared-arguments-consumed` so coming back to the query does not add
   * another.
   */
  sharedArguments?: { tupleBindings: ArgumentTupleBinding[]; scalarBindings: ArgumentScalarBinding[] } | null;
}>();

const emit = defineEmits<{
  (e: 'creation-consumed'): void;
  (e: 'query-created', payload: QueryCreatedPayload): void;
  (e: 'update:versionNumber', version: number | null): void;
  (e: 'query-load-failed'): void;
  (e: 'scratch-saved', payload: { id: string; name: string; libraryId: string }): void;
  /**
   * An argument set was saved from this screen — a different event from
   * `scratch-saved`, which is about the query. The Argument sets rail lists
   * saved sets from the server, so without this a set saved here was stale
   * there until something else triggered a load.
   */
  (e: 'argument-set-saved', payload: { id: string }): void;
  (e: 'query-deleted', id: string): void;
  /**
   * A test or a benchmark was created from the run sentence, or an existing
   * test was clicked in the Tests tab. The object exists in the library either
   * way; this is the page taking you to it, which is the only reasonable next
   * step after "create test" and the whole point of the row.
   */
  (e: 'open-entity', payload: { type: 'test' | 'benchmark'; id: string }): void;
  /**
   * Copy a share link for what is in the editor. The page builds the link: it
   * holds the router, and with it the path the app is served under.
   */
  (e: 'share', request: ShareRequest): void;
  (e: 'shared-arguments-consumed'): void;
}>();

const creationContext = ref<{ libraryId: string; libraryName: string } | null>(null);
const lastCreationToken = ref<number | null>(null);
const queriesStore = useQueriesStore();
const backendsStore = useBackendsStore();
const benchmarksStore = useBenchmarksStore();
const apiClient = useApiClient();

// Query state management
type QueryState = 'creating' | 'saving' | 'active' | 'editing';
const queryState = ref<QueryState>('creating');

// Query data
const queryName = ref('');
const queryDescription = ref('');
const versionComment = ref('');
const queryId = ref('');
// The Details footer's "Created" note; the query list never needed it, so it
// was never kept.
const queryCreatedAt = ref<string | null>(null);
/** Who made the query and who last changed it, with when, for the Details footer. */
const queryAuthorship = ref<{ createdBy: string | null; modifiedAt: string | null; modifiedBy: string | null }>({
  createdBy: null,
  modifiedAt: null,
  modifiedBy: null,
});
const queryConcurrency = ref<string | null>(null);

/** The library the open query belongs to — where a save would land. */
const queryLibraryId = ref<string | null>(null);
/** The query's `isPartOf` as loaded: its library and any groups it is in. */
const queryParents = ref<string[]>([]);

// Backend selection (query level - default backend). NONE_BACKEND is "names
// no backend of its own", which falls back to the library's default.
const NONE_BACKEND = 'none';
const defaultBackend = ref<string>(NONE_BACKEND);

// Backend selection (execution context - which backend to execute against).
// Empty until something resolves one; Run waits for a choice rather than
// quietly running against the empty in-memory store.
const selectedBackend = ref<string>('');

/**
 * What a chosen default backend is stored as.
 *
 * The in-memory Oxigraph is not a Backend entity — it is an execution mode with
 * a reserved id — so writing that id into `defaultBackend` would leave a
 * reference to something the store does not contain, which is why the library
 * dialog keeps it out of its own default-backend list. "Names no backend" and
 * "runs in memory" are the same state here, so it is stored as null and read
 * back as the in-memory option; nothing is lost and no dangling IRI is written.
 */
function toStoredBackend(value: string): string | null {
  return !value || value === NONE_BACKEND || value === EPHEMERAL_BACKEND_ID ? null : value;
}

// Media type selection (execution context - which format to request)
const selectedMediaType = ref<string>('application/sparql-results+json');
// Details, not Arguments: opening a query — new or saved — you want to know
// what it is before you want to know what you can pass it. Run moves you to
// Results, which is the only tab worth being taken to without asking.
const editorExpansion = useEditorExpand();

/*
 * The pop-out is named rather than given a generated id: Diff and the version
 * rows enlarge the editor from outside the slot that would hand them one.
 */
const QUERY_EDITOR_REGION = 'query-editor';

/** The diff is a pop-out view; the page below has no room for it. */
function handleExpandedChange(value: boolean) {
  if (!value) showDiff.value = false;
}

/** The run row asks, because it is drawn outside the region that knows. */
const editorExpanded = computed(() => editorExpansion.isExpanded(QUERY_EDITOR_REGION));

/**
 * What Diff compares, named on the button — or empty, which is what makes it
 * disabled. `planVersionDiff`'s rule, shared with rules: edits against the
 * version they were made on, else the open version against current.
 */
const diffButtonTitle = computed(() =>
  diffPlan.value ? `Diff ${diffPlan.value.left.label} → ${diffPlan.value.right.label}` : '',
);

/** Kept per rail, so a visit to another rail or another query keeps the tab. */
const activeResultsTab = useRememberedTab<QueryInspectorTab>('query', QUERY_INSPECTOR_TABS, 'details');
const queryResultsPanelRef = ref<InstanceType<typeof QueryResultsPanel> | null>(null);
// The library is passed so the switcher can offer sets made elsewhere in it,
// with their fit against this query. See `useArgumentSets.loadArgumentSets`.
const argumentSetsComposable = useArgumentSets(
  queryId,
  'query',
  () => queryLibraryId.value || activeLibraryId.value,
  {
    onSaved: (id) => emit('argument-set-saved', { id }),
    // A scratch query's sets key on the scratch id: `queryId` is `''` until
    // there is a v1, and a query on a read-only deployment never gets one.
    scratchTargetId: () => props.scratchId ?? null,
  },
);

// Loading state
const queryLoading = ref(false);
const loadError = ref<string | null>(null);
const currentQueryId = ref<string | null>(null);

// Backends cache
const availableBackends = computed<ApiBackend[]>(() => backendsStore.backends.value);
const selectedBackendRecord = computed(() => availableBackends.value.find((backend) => backend.id === selectedBackend.value) ?? null);
const backendsLoading = computed(() => backendsStore.loading.value);
/** Whether the backends list has loaded. After that, an id it lacks is one this caller cannot use. */
const backendsListLoaded = computed(() => backendsStore.loaded?.value ?? false);
const backendsError = computed(() => backendsStore.error.value);

// SPARQL editor state
const queryCode = ref('');
// Extensions defined after executeQuery is available
let extensions = shallowRef([
  ...languageExtensionsFor('application/sparql-query'),
  rdfSyntaxHighlighting,
  useCommentKeymap(),
  useEditorKeymaps(),
]);
const queryType = ref<QueryTypeValue | null>(null); // Stores the detected query type (sqlibQueryType:* IRIs)
/**
 * For an update, whether its graphs can be chosen here. `null` for a query,
 * which always can. Read from the text, so a draft follows its edits; parsed
 * after typing pauses, as a long update costs a parse per keystroke otherwise.
 */
const debouncedQueryCode = refDebounced(queryCode, 300);
const updateGraphs = computed<UpdateGraphsState | null>(() => {
  const state = updateGraphsState(debouncedQueryCode.value, selectedBackendRecord.value?.backendType);
  if (state === 'query') return null;
  if (state === 'unparsed') return isUpdateQueryType(queryType.value) ? 'choose' : null;
  return state;
});
/**
 * The type the output formats follow. A saved version names its type; a draft
 * that parses as an update counts as one, so its "as" offers Result and RDF
 * Patch, and a patch run previews instead of writing.
 */
const formatQueryType = computed<QueryTypeValue | null>(() =>
  queryType.value ?? (updateGraphs.value !== null ? QueryTypeIri.update : null));
/** The run sends the chosen graphs: always for a query, and for an update that can take them. */
const takesGraphs = computed(() => updateGraphs.value === null || updateGraphs.value === 'choose');

/** SELECT / ASK / CONSTRUCT for the footer pill — "valid" alone does not say
 *  what a caller gets back. */
const queryTypeLabel = computed(() => {
  const key = getQueryTypeKeyFromIri(queryType.value);
  return key ? key.toUpperCase() : null;
});

const { validationState, validationError, detectedInputs, detectedOutputs } = useQueryValidation({
  apiClient,
  queryCode,
});

/*
 * Read by the arguments focus overlay, which had the markup but not these —
 * they were left behind when the panel was extracted to QueryResultsPanel.vue,
 * where the same two computeds live over props. In a template an undefined name
 * is simply falsy, so nothing errored: the overlay's "Query Outputs" section
 * never rendered, and its "No arguments detected in query" empty state rendered
 * always, including for a query whose arguments were sitting right above it.
 * See issue #52.
 */
const hasDetectedArguments = computed(() => {
  const inputs = detectedInputs.value;
  if (!inputs) return false;
  return (
    (inputs.limitParameters?.length ?? 0) > 0 ||
    (inputs.offsetParameters?.length ?? 0) > 0 ||
    (inputs.valuesInputs?.length ?? 0) > 0
  );
});

const hasDetectedOutputs = computed(() => (detectedOutputs.value?.length ?? 0) > 0);

const {
  currentVersion,
  selectedVersion,
  selectedVersionNumber,
  currentVersionNumberForDisplay,
  versionOptions,
  showDiff,
  diffLeftVersion,
  diffRightVersion,
  diffLeftQuery,
  diffRightQuery,
  diffLeftLabel,
  diffRightLabel,
  hasDraftEdits,
  diffPlan,
  applyCurrentVersionLocalState,
  adoptNewVersion,
  loadVersionsForQuery,
  toggleDiff,
  updateDiffLeftVersion,
  updateDiffRightVersion,
  swapDiffVersions,
  loadDiffVersions,
  loadedVersionQueryString,
  loadedSlotPolicies,
} = useQueryVersions({
  apiClient,
  toast,
  queryId,
  queryCode,
  versionComment,
  queryType,
  queryConcurrency,
  emitVersionNumber: (version) => emit('update:versionNumber', version),
  preferredVersionId: () => preferredVersion.value,
});

/*
 * The active environment's version of this query. A run by the query's id
 * executes it, so the editor opens on it; under `latest` it is the current
 * version. Null when an environment is picked that does not hold the query.
 */
const {
  environmentsByVersion,
  activeEnvironment,
  activeEnvironmentVersion,
} = useEnvironmentVersions(() => versionOptions.value.map((option) => option.value));
const preferredVersion = computed(() => (
  activeEnvironment.value ? activeEnvironmentVersion.value : currentVersion.value
));

const environmentPill = computed(() => {
  const env = activeEnvironment.value;
  if (!env || isScratch.value) return null;
  const option = versionOptions.value.find((o) => o.value === activeEnvironmentVersion.value);
  return { name: env.name, versionNumber: option ? parseInt(option.label, 10) : null };
});

/*
 * Picking another environment shows its version, unless the route names a
 * version or the editor holds unsaved edits: a deliberate choice wins.
 */
watch(preferredVersion, (next) => {
  if (isScratch.value || queryLoading.value || props.versionNumber != null || isDirty.value) return;
  const target = next ?? currentVersion.value;
  if (target && target !== selectedVersion.value) selectedVersion.value = target;
});

/*
 * One editor serves the whole section, so the query you switch to arrives as
 * new text in the instance the last one was written in — undo history and all,
 * until this re-creates it. See `useEditorDocumentKey`: the identity is the
 * query (or scratch record) and the version being viewed, since selecting
 * another version swaps the body just as thoroughly as selecting another
 * query does.
 */
const { documentKey: editorDocumentKey, noteUserEdit: noteQueryCodeEdit } = useEditorDocumentKey(
  () => [
    props.scratchId ?? '',
    currentQueryId.value ?? props.queryId ?? '',
    selectedVersion.value ?? '',
  ].join('|'),
  () => queryCode.value,
);

/** What the editor types into. Everything else that writes `queryCode` — a
 *  load, Format, discarding changes — is not a keystroke and must not stop the
 *  editor being re-created for a document that is still on its way. */
function applyEditedQueryCode(value: string) {
  noteQueryCodeEdit();
  queryCode.value = value;
}

/** Where the Prefix Manager's "Add to editor" lands while this screen is up. */
useEditorAsPrefixTarget({
  label: 'the query',
  contentType: 'application/sparql-query',
  read: () => queryCode.value,
  write: applyEditedQueryCode,
});

// Dirty state tracking for unsaved query changes
const { isDirty, resetDirtyState } = useQueryDirtyState({
  queryCode,
  currentVersion,
  selectedVersion,
  loadedQueryString: loadedVersionQueryString,
});

const graphDataset = useGraphDataset();

/*
 * The last run error, for the page tools. The execution composable reports a
 * failure only as a toast, so its toast is wrapped to keep the message.
 */
const lastRunError = ref<string | null>(null);
const executionToast = {
  success: (message: string) => { lastRunError.value = null; toast.success(message); },
  error: (message: string) => { lastRunError.value = message; toast.error(message); },
};

const { executionResult, isExecuting, executeQuery: executeQueryOriginal } = useQueryExecution({
  apiClient,
  toast: executionToast,
  queryId,
  selectedBackend,
  selectedMediaType,
  selectedVersion,
  currentVersion,
  preferredVersion,
  activeResultsTab,
  queryType: formatQueryType,
  noneBackendId: NONE_BACKEND,
  /*
   * What "Run with" is pointing at. A saved version executes by id; the
   * draft has no server copy, so its values go inline instead — which is the
   * whole point of being able to run a draft at all (design §1).
   */
  getSelectedArgumentSetId: () => argumentSetsComposable.executionArgumentSetId.value,
  getInlineArguments: () => argumentSetsComposable.inlineExecutionPayload(),
  /*
   * The ad-hoc run has no version to name — not the query's, so not the
   * argument set's either. What is on screen is what runs, arguments included.
   */
  getAdHocArguments: () => argumentSetsComposable.visibleValuesPayload(),
  getDataset: () => (takesGraphs.value ? graphDataset.payload() : null),
  getBackendName: (id) => backendLabel(id),
  isDirty,
  queryCode,
});

const executedAtFocus = computed<string | null>(() => {
  return executionResult.value?.executedAt ?? null;
});

// Panel sizing
const workAreaRef = ref<HTMLElement | null>(null);
const {
  panelWidthPercent: leftPanelWidth,
  startResize: startVerticalResize,
  isResizing,
  collapsed: rightPanelCollapsed,
  resetWidth: resetPanelWidth,
} = usePanelResize({
  containerRef: workAreaRef,
  storageKey: 'query',
  collapsible: true,
  initialWidthPercent: 60,
});

// Wrap executeQuery to expand the results panel when executing
/** A run was asked for with no graphs chosen; the reading clause asks before it goes. */
const askingEmptyRun = ref(false);

const executeQuery = async (options: { allowEmptyDataset?: boolean } = {}) => {
  askingEmptyRun.value = false;
  if (!options.allowEmptyDataset && takesGraphs.value && datasetSummary(graphDataset.payload()) === 'none') {
    askingEmptyRun.value = true;
    return;
  }
  // Always expand the panel when executing (whether it was collapsed or not)
  rightPanelCollapsed.value = false;

  // Switch to the results tab to show query results
  activeResultsTab.value = 'results';

  // Run from the popped-out editor opens the popped-out results. The editor
  // covers the page, so the results tab behind it would not be seen.
  if (editorExpanded.value) {
    editorExpansion.collapse();
    showResultsFocus.value = true;
  }

  // Execute the query
  return await executeQueryOriginal();
};

// Add execute keymap now that executeQuery is available
extensions.value = [...extensions.value, useExecuteKeymap(executeQuery)];

/*
 * The Code button no longer opens a dialog: the snippet lives in the
 * inspector's Code tab, built from the same execute payload the Run button
 * sends. The button selects that tab.
 */

// Computed states
const isCreating = computed(() => queryState.value === 'creating');
const isSaving = computed(() => queryState.value === 'saving');
const isActive = computed(() => queryState.value === 'active');
const isEditing = computed(() => queryState.value === 'editing');
const isNewQuery = computed(() => queryState.value === 'creating' || queryState.value === 'saving');

// Helper to get a concurrency token
const fetchLatestConcurrencyToken = async (id: string): Promise<string | null> => {
  try {
    const detail = await queriesStore.fetchQuery(id);
    return detail.ifMatch ?? queriesStore.concurrency[id] ?? null;
  } catch (error) {
    console.error('[QueryWorkArea] Failed to fetch latest concurrency token:', error);
    return queriesStore.concurrency[id] ?? null;
  }
};

const {
  // The Details tab's fields all save through `persistQueryFields` below, and
  // these are how it handles a 412: one answer to a concurrent write rather
  // than one per field.
  isConcurrencyError,
  refreshQueryConcurrency,
} = useQueryMetadata({
  queriesStore,
  queryConcurrency,
  selectedVersionNumber,
  currentVersionNumberForDisplay,
  versionOptions,
  applyCurrentVersionLocalState,
  hydrateFromQuery,
});

/*
 * The execution row's list — which backend Run goes to this time.
 *
 * No None here either: it was a choice that could only produce a failed run,
 * and the in-memory store is always there to run against instead.
 */
const backendOptions = computed(() => {
  const optionMap = new Map<string, string>();
  optionMap.set(EPHEMERAL_BACKEND_ID, EPHEMERAL_BACKEND_LABEL);
  for (const backend of availableBackends.value) {
    optionMap.set(backend.id, backend.name);
  }
  // Before the list loads, a default or pick is kept by its id. After, an id
  // the list lacks is a backend this caller cannot run against: it is left out.
  const ensureOption = (value: string) => {
    if (!value || value === NONE_BACKEND || optionMap.has(value) || backendsListLoaded.value) {
      return;
    }
    optionMap.set(value, value);
  };
  ensureOption(defaultBackend.value);
  ensureOption(selectedBackend.value);
  // The default this query starts on carries where it comes from.
  const defaultId = effectiveDefaultBackend.value;
  const source = effectiveDefaultSource.value;
  if (defaultId && source && optionMap.has(defaultId)) {
    const sourceLabel = source === 'environment' ? `${runEnvironmentName.value} default` : `${source} default`;
    optionMap.set(defaultId, `${optionMap.get(defaultId)} · ${sourceLabel}`);
  }
  return Array.from(optionMap.entries()).map(([value, label]) => ({ value, label }));
});

/*
 * The library this query belongs to, and the default it hands down.
 *
 * A query that names no backend of its own runs on its library's default; see
 * `lib/backendDefaults.ts` for the whole order. A query being drafted belongs
 * to the library it is being drafted in.
 */
const librariesStore = useLibrariesStore();
const owningLibraryId = computed(() => {
  // `isPartOf` can name groups beside the one library; the library is the one
  // the libraries store knows.
  const known = queryParents.value.find((id) => librariesStore.libraries.value.some((library) => library.id === id));
  return known || queryLibraryId.value || creationContext.value?.libraryId || activeLibraryId.value || null;
});
const libraryDefaultBackend = computed<string | null>(() => {
  const libraryId = owningLibraryId.value;
  if (!libraryId) return null;
  return librariesStore.libraries.value.find((library) => library.id === libraryId)?.defaultBackend ?? null;
});

/*
 * The active environment's default backend. It applies only to a query of the
 * library the environment belongs to; under `latest` there is none.
 */
const runEnvironmentName = computed<string | null>(() => {
  const env = activeEnvironment.value;
  return env && env.isPartOf === owningLibraryId.value ? env.name : null;
});
const environmentDefaultBackend = computed<string | null>(() => {
  const env = activeEnvironment.value;
  return env && env.isPartOf === owningLibraryId.value ? env.defaultBackend ?? null : null;
});

function backendLabel(id: string | null | undefined): string {
  if (!id) return '';
  if (id === EPHEMERAL_BACKEND_ID) return EPHEMERAL_BACKEND_LABEL;
  return backendDisplayName(id, availableBackends.value, backendsListLoaded.value);
}

/*
 * The Details tab's Default Backend dropdown.
 *
 * None heads it, and says what None means here: the library's default when the
 * library has one, otherwise a choice made at run time. The in-memory store is
 * not offered as a default — it is empty at the start of every run, so it is a
 * run-bar choice, never a standing one; a query's last run there is remembered
 * by the run bar instead. Whatever the query currently points at stays in the
 * list even if it is no longer a known backend, so opening such a query shows
 * the id rather than silently reading as None.
 */
const detailsBackendOptions = computed(() => {
  const optionMap = new Map<string, string>();
  optionMap.set(
    NONE_BACKEND,
    libraryDefaultBackend.value
      ? `Library default (${backendLabel(libraryDefaultBackend.value)})`
      : 'None — choose when running',
  );
  // In an environment with its own default, that default runs instead of this one.
  if (environmentDefaultBackend.value) {
    optionMap.set(
      NONE_BACKEND,
      `${runEnvironmentName.value} default (${backendLabel(environmentDefaultBackend.value)})`,
    );
  }
  for (const backend of availableBackends.value) {
    optionMap.set(backend.id, backend.name);
  }
  const current = defaultBackend.value;
  if (current && current !== NONE_BACKEND && !optionMap.has(current)) {
    optionMap.set(current, backendDisplayName(current, availableBackends.value, backendsListLoaded.value));
  }
  return Array.from(optionMap.entries()).map(([value, label]) => ({ value, label }));
});

/** The default this query runs on: the environment's, its own, else its library's. */
const effectiveDefaultBackend = computed<string | null>(
  () => environmentDefaultBackend.value ?? toStoredBackend(defaultBackend.value) ?? libraryDefaultBackend.value,
);

/** Which default the run bar starts on, for its label. */
const effectiveDefaultSource = computed(() => queryDefaultSource({
  environmentDefault: environmentDefaultBackend.value,
  queryDefault: toStoredBackend(defaultBackend.value),
  libraryDefault: libraryDefaultBackend.value,
  isAvailable: isBackendAvailable,
}));

/*
 * Whether a backend can still be run against. Until the list has loaded every
 * candidate is taken at its word, so a slow list does not empty the run bar.
 */
function isBackendAvailable(id: string): boolean {
  if (id === EPHEMERAL_BACKEND_ID || (availableBackends.value.length === 0 && !backendsListLoaded.value)) return true;
  return availableBackends.value.some((backend) => backend.id === id);
}

/** The id the run bar's pick is kept under: the scratch id until the query is saved. */
const backendPickId = computed(() => props.scratchId || queryId.value || null);

/** Point the run bar where this query should start: last pick, default, library default. */
function resolveRunBackend() {
  selectedBackend.value = resolveQueryBackend({
    lastPick: getLastBackend('query', backendPickId.value, runEnvironmentName.value),
    environmentDefault: environmentDefaultBackend.value,
    queryDefault: toStoredBackend(defaultBackend.value),
    libraryDefault: libraryDefaultBackend.value,
    isAvailable: isBackendAvailable,
  }) ?? '';
}

/** The run bar's own choice, remembered in this browser for this query. */
function pickRunBackend(value: string) {
  selectedBackend.value = value;
  setLastBackend('query', backendPickId.value, value || null, runEnvironmentName.value);
}


const mediaTypeOptions = computed(() => getAllMediaTypeOptions());
// The run bar heads the formats by result shape and greys the ones this query
// type would not usually answer with — selectable still, just not suggested.
const mediaTypeChoiceGroups = computed(() => getMediaTypeChoiceGroups(formatQueryType.value));
const argumentSetOptions = computed(() => {
  const options = argumentSetsComposable.argumentSets.value.map(set => ({
    value: set.id,
    label: set.name || set.id,
  }));
  // The sets load a page at a time (#197), so the open set may not be listed.
  const open = argumentSetsComposable.currentSet.value;
  if (open && !options.some(option => option.value === open.id)) {
    options.unshift({ value: open.id, label: open.name || open.id });
  }
  return options;
});
const argumentSetLoading = computed(() => argumentSetsComposable.isLoading.value);
/** True while this browser's default argument set for the query is being applied. */
const argumentDefaultPending = ref(false);

/* ------------------------------------------------------------------ *
 * The run sentence (design 3b)
 * ------------------------------------------------------------------ */

/**
 * The "with" clause.
 *
 * A query's inputs are its arguments and, for a query that reads, its graphs.
 * The arguments term is either a named set (saved or scratch) or whatever is
 * typed into the Arguments panel. Pressing either term shows that panel — the
 * values are a table, and a dropdown is not somewhere you read one.
 */
const runInputs = computed<RunBarPick[]>(() => {
  const summary = argumentsSummary.value;
  return [{
    key: 'arguments',
    kind: 'arguments',
    value: summary,
    empty: !summary,
    pending: !summary && (argumentDefaultPending.value || inputsUndetected.value),
    icon: 'arguments',
    title: summary
      ? `Arguments: ${summary} — open the Arguments tab to change them`
      : 'No arguments — open the Arguments tab to choose a set or type values',
  }];
});

/** The text has parameters the detector has not reported on yet. */
const inputsUndetected = computed(() =>
  detectedInputs.value === null && queryCode.value.trim().length > 0 && validationState.value !== 'error');

/** The text has outputs the detector has not reported on yet. */
const outputsUndetected = computed(() =>
  (detectedOutputs.value ?? []).length === 0 && queryCode.value.trim().length > 0
  && (validationState.value === 'idle' || validationState.value === 'validating'));

const argumentsSummary = computed(() => {
  const selection = argumentSetsComposable.selection.value;
  if (selection.kind !== 'none') {
    const label = argumentSetsComposable.stateLabel.value;
    const name = argumentSetsComposable.name.value || 'unnamed set';
    return label ? `${name} ${label}` : name;
  }
  const inputs = detectedInputs.value;
  const count = (inputs?.valuesInputs?.length ?? 0)
    + (inputs?.limitParameters?.length ?? 0)
    + (inputs?.offsetParameters?.length ?? 0);
  return count ? `${count} inline` : '';
});

function showArgumentsTab() {
  /*
   * The arguments live in the right-hand panel, which a popped-out editor is
   * covering. Asking for them is asking to see them, so the pop-out gets out
   * of the way rather than switching a tab nobody can look at. Where arguments
   * themselves should live when the editor is enlarged is a separate question,
   * still open.
   */
  editorExpansion.collapse();
  activeResultsTab.value = 'arguments';
  rightPanelCollapsed.value = false;
}

/* ------------------------------------------------------------------ *
 * What the recipe can be kept as
 * ------------------------------------------------------------------ */

/*
 * Saving is "the next version", and running is "what is in the editor" —
 * which for a saved query with unsaved edits is the draft, not vN. With
 * no edits there is no draft to run: the saved version is what executes,
 * and a "Run draft" label would name a thing that is not there.
 */
/*
 * What a prefix discovered in this editor is recorded against. A draft points
 * at its scratch record, which is still a query — the Prefix Manager says
 * "Query (draft)" and links there, rather than naming the scratch machinery.
 */
const prefixSource = computed(() =>
  prefixSourceToken('query', isScratch.value ? (props.scratchId ?? null) : (queryId.value || null)),
);

/*
 * A response's prefixes are the store's, not the query's: the same query
 * answered by two endpoints can come back with two different prefix maps.
 */
const resultsPrefixSource = computed(() =>
  prefixSourceToken('results', selectedBackend.value || null),
);

const runLabel = computed(() => (isScratch.value || !isDirty.value ? 'Run' : 'Run draft'));

const creatingFromRecipe = ref<CreateTarget | null>(null);

/**
 * Why a test or a benchmark cannot be made from what is on screen.
 *
 * Both freeze *this* recipe, so both need the parts of it to be nameable: a
 * saved query for a test to point at, a saved version for a benchmark's
 * subject spec, and a real endpoint for either to run against. The ephemeral
 * store is the interesting refusal — it is empty at the start of every run, so
 * a test asserted against it would assert against nothing. `subjectKinds.ts`
 * states the same rule from the server's side: a query test names a backend or
 * gives every case a data graph, and this screen has no data graph to give.
 */
const createDisabledReason = computed<Partial<Record<CreateTarget, string | null>>>(() => {
  const noBackend = !selectedBackend.value
    ? 'Choose a backend to run against first.'
    : toStoredBackend(selectedBackend.value) === null
    ? 'Choose a real backend first — an ephemeral store is empty at the start of every run, '
      + 'so there would be nothing to measure or to assert against.'
    : null;
  const unsaved = isScratch.value || !queryId.value
    ? 'Save this query first — a test and a benchmark both name a saved query.'
    : null;
  return {
    test: unsaved ?? noBackend,
    benchmark: unsaved
      ?? (!selectedVersion.value ? 'Save a version first — a benchmark names one.' : null)
      ?? noBackend,
  };
});

async function createFromRecipe(target: CreateTarget) {
  if (createDisabledReason.value[target] || creatingFromRecipe.value) return;
  creatingFromRecipe.value = target;
  try {
    if (target === 'test') await createTestFromRecipe();
    else await createBenchmarkFromRecipe();
  } catch (error: unknown) {
    console.error(`[QueryWorkArea] Failed to create a ${target}:`, error);
    toast.error(error instanceof Error ? error.message : `Failed to create a ${target}`);
  } finally {
    creatingFromRecipe.value = null;
  }
}

async function createTestFromRecipe() {
  const libraryId = queryLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    toast.error('Choose a library first.');
    return;
  }
  // No `tags`, and that is the request: a one-click test from a record page
  // has no form to ask on, so it takes the server's default — the query's own
  // tags, copied.
  const { data: created } = await apiClient.createTest({
    name: `${queryName.value.trim() || 'Query'} — recipe`,
    subject: queryId.value,
    subjectKind: 'query',
    isPartOf: [libraryId],
  });
  await apiClient.createTestVersion(created.id, {
    expectationKind: 'smoke',
    subjectVersion: selectedVersion.value,
    backend: toStoredBackend(selectedBackend.value),
    cases: [{
      name: null,
      expected: null,
      expectedFormat: null,
      ordered: null,
      argumentSetVersion: argumentSetsComposable.executionArgumentSetId.value,
      dataGraphVersion: null,
      tupleSeeds: null,
    }],
  });
  toast.success('Created a test from this recipe — add an expectation when you know what it should return');
  emit('open-entity', { type: 'test', id: created.id });
}

/**
 * The argument reference a promoted benchmark should name.
 *
 * A **test** pins a version — it asserts a result, and a result is only an
 * assertion about the values that produced it. A **benchmark** names the set
 * and lets it float, because the plan screen's argument axis is built from set
 * IRIs and because argument sets are meant to become generators, which have no
 * version to pin. Reproducibility is carried by the run, which records what the
 * reference resolved to (issue #246).
 *
 * Null when the panel is on an unsaved draft: there is nothing on the server to
 * name, and pointing at the set would run values the user is not looking at.
 */
function promotedArgumentSetId(): string | null {
  if (!argumentSetsComposable.executionArgumentSetId.value) return null;
  return argumentSetsComposable.selectedSetId.value;
}

async function createBenchmarkFromRecipe() {
  const experiment = await benchmarksStore.createExperiment({
    name: `${queryName.value.trim() || 'Query'} — recipe`,
    description: null,
    status: 'Active',
    // The experiment lives with the query it measures, which is what decides
    // who may see and run it.
    isPartOf: (queryLibraryId.value || activeLibraryId.value)!,
  });
  await benchmarksStore.createVersion(experiment.id, {
    subjectSpecs: [{
      subject: selectedVersion.value!,
      backends: [toStoredBackend(selectedBackend.value)!],
      inputs: [promotedArgumentSetId() ?? NO_ARGUMENTS_IRI],
    }],
    ...emptySettings(),
  });
  toast.success('Created a benchmark from this recipe — press Run on it to collect timings');
  emit('open-entity', { type: 'benchmark', id: experiment.id });
}

/*
 * The metadata panel used to carry a persistent error banner for a failed
 * load. Its toast still fires, but a toast expires and the editor is left
 * showing an empty body that looks like an empty query rather than a failure,
 * so the overlay says so until something else is selected.
 */
const editorOverlayActive = computed(() => queryLoading.value || loadError.value !== null);
const editorOverlayMessage = computed(() => {
  if (queryLoading.value) {
    return 'Loading query data…';
  }
  if (loadError.value) {
    return loadError.value;
  }
  return '';
});

/*
 * The panel is unavailable when there is nothing to detect arguments from —
 * not merely because the query is unsaved.
 *
 * It used to close over any unsaved change, because a draft ran through
 * `POST /sparql`, which took a query string and nothing else: the values were
 * unusable, so showing them would have been a lie. That route now takes the
 * same argument payload `/execute` does, so an edited query runs with what is
 * on screen and the panel is telling the truth again.
 */
const argumentsOverlayActive = computed(() => {
  if (queryLoading.value) return true;
  if (validationState.value === 'error') return true;
  if (validationState.value === 'idle' && !queryCode.value.trim()) return true;
  return false;
});

const argumentsOverlayMessage = computed(() => {
  if (queryLoading.value) {
    return 'Loading query data…';
  }
  if (validationState.value === 'error') {
    return 'Query is invalid';
  }
  if (validationState.value === 'idle' && !queryCode.value.trim()) {
    return 'Enter a query to detect arguments';
  }
  return '';
});

const resultsOverlayActive = computed(() => queryLoading.value || isExecuting.value);
const resultsOverlayMessage = computed(() => {
  if (queryLoading.value) {
    return 'Loading query data…';
  }
  if (isExecuting.value) {
    return 'Executing query…';
  }
  return '';
});
watch(
  () => props.creationRequest,
  (request) => {
    if (!request) {
      return;
    }
    if (request.id === lastCreationToken.value) {
      return;
    }
    beginCreate(request);
    lastCreationToken.value = request.id;
    emit('creation-consumed');
  },
);

/* ------------------------------------------------------------------ *
 * Scratch mode.
 *
 * The editor is the same component; what changes is where the body lives.
 * A scratch query has no version endpoints behind it, so `currentVersion`
 * stays null and Run routes down the direct-execution path on its own —
 * running an unsaved body is not a special case here, it is the only case.
 * ------------------------------------------------------------------ */

const draftsStore = useCallableDrafts();
const argumentSetDrafts = useArgumentSetDrafts();
// Scratch inherits the selected library at save; no target picker in v1
// (the nav doc's open question, resolved that way in the plan).
const { activeLibraryId } = useActiveLibrary();

/*
 * Load, autosave, flush — the four hazards of an unsaved body, handled the
 * same way in every section that has one. This work area only says what a
 * scratch *query* is: its body is the SPARQL, and its signature is whatever
 * the validator last detected in it.
 */
const {
  isScratch,
  hydrating: hydratingScratch,
  savedAt: scratchSavedAt,
  flush: flushScratch,
} = useScratchRecord({
  scratchId: () => props.scratchId,
  missingMessage: 'That scratch query is not in this browser',
  track: [queryCode, queryName, queryDescription, defaultBackend],
  hydrate: (record) => {
    resetDraftState();
    creationContext.value = null;
    loadError.value = null;
    queryLoading.value = false;
    queryState.value = 'creating';
    queryName.value = record.name;
    queryDescription.value = record.description ?? '';
    queryCode.value = typeof record.body === 'string' ? record.body : (record.queryString ?? '');
    // Chosen in Details before save; without it the choice survives only
    // until the tab is reloaded, which is the kind of silent loss the scratch
    // record exists to prevent.
    defaultBackend.value = record.defaultBackend ?? NONE_BACKEND;
    resolveRunBackend();
    // Nothing on the server to compare against, so nothing is ever "dirty".
    loadedVersionQueryString.value = queryCode.value;
  },
  collect: (record) => ({
    name: queryName.value || record.name,
    description: toNullable(queryDescription.value),
    defaultBackend: toStoredBackend(defaultBackend.value),
    body: queryCode.value,
    outputs: detectedOutputs.value ?? [],
    inputTuples: detectedInputs.value?.valuesInputs ?? [],
    limitParameters: detectedInputs.value?.limitParameters ?? [],
    offsetParameters: detectedInputs.value?.offsetParameters ?? [],
  }),
});

/**
 * The last run, kept in the browser between visits.
 *
 * A result lived only in this component, so opening another query and coming
 * back lost it — the rows had to be fetched again to be read again. The cache
 * holds one run per record, replaced by the next run of that record; see
 * `lib/lastRunCache.ts` for what it will and will not keep.
 */
const lastRunKey = computed(() => (isScratch.value
  ? runCacheKey('query-scratch', props.scratchId)
  : runCacheKey('query', currentQueryId.value ?? props.queryId ?? null)));

/** What the cache holds for the open record, so a restore is not re-saved. */
let heldRun: string | null = null;

watch(
  lastRunKey,
  (key, previous) => {
    if (key === previous) return;
    const restored = loadLastRun<QueryExecutionResultPayload>(key);
    heldRun = restored ? JSON.stringify(restored) : null;
    executionResult.value = restored;
  },
  { immediate: true },
);

watch(executionResult, (result) => {
  // A run in progress clears the panel first; that is not a run to remember,
  // and forgetting the last one here would empty the pane on every Run.
  if (!result) return;
  const serialised = JSON.stringify(result);
  // Restoring is not running: re-writing here would move this record to the
  // front of the eviction queue every time it was merely looked at.
  if (serialised === heldRun) return;
  heldRun = serialised;
  saveLastRun(lastRunKey.value, result);
});

/* ------------------------------------------------------------------ *
 * Details autosave for a *saved* query.
 *
 * The Details tab renders Name, Description and Default Backend as editable
 * fields, and until the metadata panel was removed the same three were editable
 * through its Edit dialog — which was the only one of the two that actually
 * saved. Typing in the Details fields updated a local ref and nothing else, so
 * the change looked accepted and vanished on the next load. Now the panel is
 * gone, these fields are the only way to edit any of it, so they have to
 * persist.
 *
 * The body is not touched here: a query's SPARQL is versioned and goes through
 * save, while these are properties of the entity and are saved directly,
 * exactly as the Edit dialog saved them.
 * ------------------------------------------------------------------ */

let identitySaveHandle: ReturnType<typeof setTimeout> | null = null;

/**
 * Write a few entity fields, retrying once past a lost concurrency race.
 *
 * The update is a partial one: only the named fields are sent, so a replay
 * after a 412 cannot clobber a body edit or anything else the other writer
 * touched.
 */
/** True when the write landed, so a caller that changed local state first can
 *  put it back when it did not. */
async function persistQueryFields(payload: Record<string, unknown>, failureMessage: string): Promise<boolean> {
  const id = queryId.value;
  if (!id || isScratch.value) return false;

  const send = async (token: string | null) =>
    queriesStore.updateQuery(id, payload, token ?? undefined);

  try {
    await send(await fetchLatestConcurrencyToken(id));
    return true;
  } catch (error) {
    // A 412 here means something else wrote the entity between our read and
    // our write. Re-read the token and try once.
    if (isConcurrencyError(error)) {
      try {
        await send(await refreshQueryConcurrency(id));
        return true;
      } catch (retryError) {
        const message = retryError instanceof Error ? retryError.message : failureMessage;
        toast.error(message);
        return false;
      }
    }
    const message = error instanceof Error ? error.message : failureMessage;
    console.error(`[QueryWorkArea] ${failureMessage}:`, error);
    toast.error(message);
    return false;
  }
}

async function persistIdentity() {
  await persistQueryFields(
    { name: queryName.value, description: queryDescription.value || null },
    'Failed to save name',
  );
}

watch([queryName, queryDescription], () => {
  if (isScratch.value || hydratingScratch.value || queryLoading.value || isNewQuery.value) return;
  if (identitySaveHandle) clearTimeout(identitySaveHandle);
  identitySaveHandle = setTimeout(() => {
    identitySaveHandle = null;
    void persistIdentity();
  }, 600);
});

/**
 * The Details tab's Default Backend dropdown.
 *
 * One click is the whole edit — there is nothing to debounce the way typing a
 * name needs — so it saves immediately, and on its own: a query left on the
 * in-memory fallback stores nothing until someone actually picks something,
 * rather than having a rename quietly write a backend it never chose. While the
 * query is still scratch there is nothing to save to and the choice rides along
 * in the create call at save.
 *
 * The execution selector follows only when it was sitting on the old default,
 * which is where loading a query leaves it. Once it has been pointed somewhere
 * else deliberately, changing the default does not drag it back.
 */
function handleDetailsBackendChange(value: string) {
  const previous = defaultBackend.value;
  if (value === previous) return;
  /*
   * Replacing a default someone set is asked about first; it changes where
   * everyone's runs of this query go. Setting one where there was none, or
   * clearing one, is plain enough not to.
   */
  const previousStored = toStoredBackend(previous);
  const nextStored = toStoredBackend(value);
  if (previousStored && nextStored) {
    pendingDefaultBackend.value = value;
    return;
  }
  applyDefaultBackend(value);
}

/** A replacement the Details picker is waiting on the user to confirm. */
const pendingDefaultBackend = ref<string | null>(null);
const defaultBackendConfirmOpen = computed({
  get: () => pendingDefaultBackend.value !== null,
  set: (open: boolean) => {
    if (!open) pendingDefaultBackend.value = null;
  },
});

function confirmDefaultBackendChange() {
  const value = pendingDefaultBackend.value;
  pendingDefaultBackend.value = null;
  if (value !== null) applyDefaultBackend(value);
}

function applyDefaultBackend(value: string) {
  const previousEffective = effectiveDefaultBackend.value;
  defaultBackend.value = value;
  if (!selectedBackend.value || selectedBackend.value === previousEffective) {
    selectedBackend.value = effectiveDefaultBackend.value ?? '';
  }
  if (isScratch.value || queryLoading.value || isNewQuery.value) return;
  void persistQueryFields({ defaultBackend: toStoredBackend(value) }, 'Failed to save default backend');
}

/**
 * Point the query at one of its versions — the Details tab's version list,
 * where the Edit-details dialog's Current Version dropdown used to be.
 *
 * "Current" is what a caller that names no version gets, so this is a
 * saved-entity decision and a single write. The editor is left showing
 * whatever it was showing: choosing what callers get is not a request to read
 * that version, and the row beside the button is there for when it is.
 */
async function setCurrentVersion(versionId: string) {
  if (!versionId || isScratch.value || versionId === currentVersion.value) return;

  const previousVersion = currentVersion.value;
  const previousNumber = currentVersionNumberForDisplay.value;
  const option = versionOptions.value.find((entry) => entry.value === versionId);
  const parsedNumber = option ? parseInt(option.label, 10) : Number.NaN;

  currentVersion.value = versionId;
  if (!Number.isNaN(parsedNumber)) {
    currentVersionNumberForDisplay.value = parsedNumber;
  }

  const saved = await persistQueryFields(
    { currentVersion: versionId },
    'Failed to set the current version',
  );
  if (!saved) {
    currentVersion.value = previousVersion;
    currentVersionNumberForDisplay.value = previousNumber;
    return;
  }
  toast.success(option ? `v${option.label} is now the current version` : 'Current version updated');
}

/*
 * The note on a version, written from the row that displays it.
 *
 * This is where a version comment is collected now: the save bar used to ask
 * for one before saving, which made every save two steps and put the input
 * nowhere near the button. Writing it here instead means Save is one click,
 * the note is typed against the version it describes, and a version saved
 * without one can be annotated later.
 *
 * Optimistic, with the previous value put back on failure: it is one short
 * string, and a note that vanishes on its own is worse than one that fails
 * loudly.
 */
async function annotateVersion({ value, comment }: { value: string; comment: string | null }) {
  if (!queryId.value || isScratch.value) return;
  const option = versionOptions.value.find((entry) => entry.value === value);
  if (!option) return;
  const versionNumber = parseInt(option.label, 10);
  if (Number.isNaN(versionNumber)) return;

  const previous = option.comment ?? null;
  const apply = (next: string | null) => {
    versionOptions.value = versionOptions.value.map((entry) => (
      entry.value === value ? { ...entry, comment: next } : entry
    ));
  };
  apply(comment);

  try {
    await queriesStore.annotateQueryVersion(queryId.value, versionNumber, comment);
  } catch (error) {
    apply(previous);
    console.error('[QueryWorkArea] Failed to save the version note', error);
    toast.error('Failed to save the note');
  }
}

/* ------------------------------------------------------------------ *
 * Drafts on saved queries.
 *
 * A versioned entity cannot be edited in place, so there is no "save": edits
 * accumulate in a browser-local draft and Save turns them into vN+1. The
 * dot in the sidebar, the pill here and the record in the store are one thing
 * seen three ways.
 * ------------------------------------------------------------------ */

const isSavingVersion = ref(false);

/*
 * The draft lifecycle every versioned work area shares: autosave, undo-to-saved,
 * Discard, and hydration that does not count as typing. The body is the SPARQL;
 * "saved" is the loaded version's text, compared without surrounding
 * whitespace, so typing back to it is an undo that leaves no draft behind (or
 * the dot never clears).
 *
 * A query with no version yet is still a saved entity with a draft against it:
 * the first Save is v1, and the edits leading to it deserve the same
 * browser-local safety net as every later one.
 */
const {
  // Set while a version is being loaded into the editor, so hydration is not
  // mistaken for typing and does not manufacture a draft of an unchanged body.
  hydrating: hydratingVersion,
  locallySavedAt,
  openDraft,
  editCount,
  notPersisted: draftNotKept,
  removeDraft,
  flushDraft,
  hydrate,
  restoreDraft,
  discardDraft: discardEntityDraft,
} = useEntityDraft<string>({
  section: 'query',
  id: () => queryId.value,
  enabled: () => !isScratch.value,
  libraryId: () => queryLibraryId.value,
  name: () => queryName.value,
  description: () => toNullable(queryDescription.value),
  editorBody: () => queryCode.value,
  applyBody: (body) => { queryCode.value = body; },
  sources: queryCode,
  savedBody: () => loadedVersionQueryString.value ?? '',
  sameBody: (a, b) => a.trim() === b.trim(),
  envelope: () => ({
    queryString: queryCode.value,
    resultKind: 'BINDINGS',
    inputTuples: detectedInputs.value?.valuesInputs ?? [],
    limitParameters: detectedInputs.value?.limitParameters ?? [],
    offsetParameters: detectedInputs.value?.offsetParameters ?? [],
    outputs: detectedOutputs.value ?? [],
  }),
});

/*
 * What each VALUES parameter does with no value (`whenEmpty` on its input
 * tuple). A mode belongs to a version, so a change is held here and sent with
 * the next Save, as `inputPolicies`.
 */
const slotPolicyEdits = ref<Record<string, WhenEmptyMode | null>>({});
watch(selectedVersion, () => { slotPolicyEdits.value = {}; });

const slotPolicyRows = computed(() =>
  (detectedInputs.value?.valuesInputs ?? []).map((vars) => {
    const key = slotKey(vars);
    const whenEmpty = key in slotPolicyEdits.value
      ? slotPolicyEdits.value[key]
      : loadedSlotPolicies.value[key] ?? null;
    return { vars: [...vars], whenEmpty };
  }),
);

const slotPoliciesDirty = computed(() =>
  Object.entries(slotPolicyEdits.value)
    .some(([key, mode]) => mode !== (loadedSlotPolicies.value[key] ?? null)),
);

function setSlotPolicy({ vars, whenEmpty }: { vars: string[]; whenEmpty: WhenEmptyMode | null }) {
  slotPolicyEdits.value = { ...slotPolicyEdits.value, [slotKey(vars)]: whenEmpty };
}

/*
 * Sent only when a mode was changed here. A text-only save leaves the modes to
 * the server, which carries them forward from the current version, so it can
 * never fail on a slot list detection has not caught up with yet. When a mode
 * did change, every slot goes with the mode Details shows.
 */
function inputPoliciesForSave(): InputPolicyInput[] {
  if (!slotPoliciesDirty.value) return [];
  return slotPolicyRows.value.map(({ vars, whenEmpty }) => ({ vars, whenEmpty }));
}

const canSave = computed(() => {
  if (!queryCode.value.trim()) return false;
  if (isScratch.value) return true;
  // Saving an unchanged body would mint a version identical to the last
  // one. Nothing to save is not an error, it is a disabled button. A changed
  // parameter mode is a change, even with the text untouched.
  return editCount.value > 0 || slotPoliciesDirty.value;
});

/** Throw the unsaved edits away and go back to the saved version. */
function discardDraft() {
  discardEntityDraft();
  toast.success('Draft discarded');
}

/**
 * Show a saved version's body.
 *
 * Selecting a *different* version already loads it, but the common case is
 * one version and an open draft: "let me see v1 again" must work when v1 is
 * already the selected version, or the draft is a one-way door. Hydrating
 * rather than typing, so looking at the saved text does not count as
 * editing back to it and quietly discard the draft.
 */
function showVersionBody(versionId: string) {
  if (versionId !== selectedVersion.value) {
    selectedVersion.value = versionId;
    return;
  }
  hydrate(() => { queryCode.value = loadedVersionQueryString.value ?? ''; });
}

/** Go back to the draft after looking at a saved version. */
function restoreDraftBody() {
  if (typeof openDraft.value?.body !== 'string') return;
  restoreDraft();
}

/*
 * The Details tab. One prop bag rather than a dozen props: it is a single view
 * of this component's state, and splitting it up here would only mean
 * reassembling it in the child.
 */
const detailsProps = computed(() => ({
  name: queryName.value,
  description: queryDescription.value,
  isScratch: isScratch.value,
  entityId: isScratch.value ? null : (queryId.value || null),
  taggableKind: 'query' as const,
  // A query saved before the field existed, or through a surface that could
  // still write None, reads as what it actually runs on.
  backendValue: defaultBackend.value || NONE_BACKEND,
  backendOptions: detailsBackendOptions.value,
  versionOptions: versionOptions.value.map((option) => ({
    value: option.value,
    label: option.label,
    comment: option.comment ?? null,
    dateModified: option.dateModified,
    createdBy: option.createdBy ?? null,
    environments: environmentsByVersion.value[option.value] ?? [],
  })),
  selectedVersion: selectedVersion.value,
  currentVersion: currentVersion.value,
  // A scratch query has no server entity to point at anything.
  canSetCurrentVersion: !isScratch.value,
  canAnnotateVersions: !isScratch.value && !!queryId.value,
  editCount: editCount.value,
  draftSavedAt: locallySavedAt.value,
  // The editor is showing the draft whenever the body has diverged from the
  // version that was loaded — which is exactly when the draft row is the
  // one that should look selected.
  draftSelected: editCount.value > 0
    && queryCode.value.trim() !== (loadedVersionQueryString.value ?? '').trim(),
  detectedInputs: detectedInputs.value,
  detectedOutputs: detectedOutputs.value ?? [],
  signaturePending: inputsUndetected.value || outputsUndetected.value,
  queryType: queryType.value,
  // One version is not a comparison, and a scratch query has no saved
  // versions to compare at all.
  canCompareVersions: !isScratch.value && versionOptions.value.length > 1,
  createdAt: isScratch.value ? null : queryCreatedAt.value,
  ...(isScratch.value ? {} : queryAuthorship.value),
  // A scratch query lives in this browser: Discard in the save bar is what
  // removes it, and there is no server entity for Delete to address.
  canDelete: !isScratch.value && !!queryId.value,
  deleting: isDeleting.value,
}));

/*
 * The share link (`lib/shareLink.ts`). Each part goes as a reference when it
 * is a saved record exactly as saved — the recipient then opens it only if
 * their access allows — and as its content otherwise, which opens for anyone.
 * The menu says which, so the sender knows what they are handing over.
 */
const shareQueryByReference = computed(() => !isScratch.value && !!queryId.value && !isDirty.value);

/** A saved argument set with no unsaved edits travels by reference. */
const shareArgumentSetId = computed(() => {
  const setId = argumentSetsComposable.selectedSetId.value;
  return setId && !argumentSetsComposable.hasDraft.value ? setId : null;
});

/*
 * The in-memory store is empty at the start of every run, so it is nothing to
 * send. A browser backend's id means nothing in another browser, so it can only
 * go as its endpoint URL — and never with its headers, which can hold keys.
 */
const shareBackend = computed<{ id: string; endpoint: string | null; browserOnly: boolean } | null>(() => {
  const id = selectedBackend.value;
  if (!id || id === NONE_BACKEND || id === EPHEMERAL_BACKEND_ID) return null;
  if (isBrowserBackendId(id)) {
    const endpoint = useBrowserBackends().get(id)?.endpoint ?? null;
    return endpoint ? { id, endpoint, browserOnly: true } : null;
  }
  return { id, endpoint: availableBackends.value.find((backend) => backend.id === id)?.endpoint ?? null, browserOnly: false };
});

const shareParts = computed<ShareLinkParts>(() => {
  const version = props.versionNumber;
  const backend = shareBackend.value;
  let argumentsLabel: string | null = null;
  if (shareArgumentSetId.value) {
    argumentsLabel = `Arguments: link to “${argumentSetsComposable.currentSet.value?.name || 'the saved set'}”`;
  } else if (argumentSetsComposable.visibleValuesPayload()) {
    argumentsLabel = 'Arguments: their values';
  }
  return {
    query: shareQueryByReference.value
      ? `Query: link to the saved query${version ? ` (v${version})` : ''}`
      : `Query: its text (${isScratch.value ? 'scratch' : 'with unsaved edits'})`,
    arguments: argumentsLabel,
    backend: backend
      ? {
        label: backend.browserOnly
          ? `Backend: ${backendLabel(backend.id)} (its endpoint URL)`
          : `Backend: ${backendLabel(backend.id)}`,
        canSendEndpoint: !backend.browserOnly && !!backend.endpoint,
      }
      : null,
  };
});

/** What the menu chose, as a request the page turns into a URL. */
function copyShareLink(choice: ShareLinkChoice) {
  const payload: SharePayload = {};
  if (!shareQueryByReference.value) {
    payload.body = queryCode.value;
    payload.name = queryName.value;
  }

  let argumentSetId: string | null = null;
  if (choice.includeArguments) {
    if (shareArgumentSetId.value) {
      argumentSetId = shareArgumentSetId.value;
    } else {
      Object.assign(payload, argumentSetsComposable.visibleValuesPayload() ?? {});
    }
  }

  let backendId: string | null = null;
  const backend = shareBackend.value;
  if (choice.includeBackend && backend) {
    if (backend.endpoint && (backend.browserOnly || choice.backendAsEndpoint)) {
      payload.endpoint = backend.endpoint;
    } else {
      backendId = backend.id;
    }
  }

  emit('share', {
    // A saved query is named even when its text travels: the text opens as
    // edits on it, for whoever can read it.
    recordId: !isScratch.value && queryId.value ? queryId.value : null,
    version: props.versionNumber ?? null,
    argumentSetId,
    backendId,
    payload,
  });
}

/** A scratch item still wearing its fallback name has to be named at save. */
const UNTITLED_PATTERN = /^Untitled query \d+$/;
const needsName = computed(() => isScratch.value && UNTITLED_PATTERN.test(queryName.value.trim()));

/**
 * Save a scratch query: create the entity in the current library, then give
 * it a body. Two requests, because that is what "a query with a first version"
 * is — the same two the Add Query dialog always made, minus the dialog.
 */
async function saveScratch(name: string) {
  const libraryId = activeLibraryId.value;
  if (!libraryId) {
    toast.error('Select a library before saving');
    return;
  }

  const scratchRecordId = props.scratchId!;
  flushScratch();

  let created;
  try {
    created = await queriesStore.createQuery({
      name,
      description: toNullable(queryDescription.value),
      defaultBackend: toStoredBackend(defaultBackend.value),
      isPartOf: [libraryId],
    });
  } catch (error) {
    // Say what happened. A Save click that produces nothing and explains
    // nothing is indistinguishable from a broken button.
    const message = error instanceof Error ? error.message : 'Failed to save';
    toast.error(`Could not save “${name}”: ${message}`);
    throw error;
  }

  /*
   * The entity exists but has no body yet. If this second call fails the
   * scratch record stays exactly where it is — the user's text is never the
   * thing that gets lost — and they are told the query was created empty,
   * because silently leaving a bodyless query in the library is worse than
   * saying so.
   */
  try {
    const inputPolicies = inputPoliciesForSave();
    await apiClient.createQueryVersion(created.id, {
      queryVersion: {
        queryString: queryCode.value.trim(),
        comment: null,
      },
      ...(inputPolicies.length > 0 ? { inputPolicies } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save';
    toast.error(`Created “${name}” but could not save its first version: ${message}`);
    throw error;
  }

  /*
   * The argument sets made while this was a draft were filed under the scratch
   * id, which nothing will ask for again. Moved before the id changes under
   * them, so the switcher on the saved query lists the same sets it did a
   * moment ago rather than starting empty.
   */
  argumentSetDrafts.rekeyTarget(scratchRecordId, created.id);
  // A backend picked in the run bar while this was a draft stays picked: the
  // saved query would otherwise reopen on its default.
  if (selectedBackend.value && selectedBackend.value !== effectiveDefaultBackend.value) {
    setLastBackend('query', created.id, selectedBackend.value, runEnvironmentName.value);
  }
  setLastBackend('query', scratchRecordId, null, runEnvironmentName.value);
  draftsStore.remove(scratchRecordId);
  toast.success(`Saved “${name}” as v1`);
  emit('scratch-saved', { id: created.id, name, libraryId });
}

/**
 * Save pressed on a still-unnamed scratch query. The name lives in exactly
 * one field, so this opens that field rather than asking again somewhere else.
 */
function promptForNameInDetails() {
  activeResultsTab.value = 'details';
  rightPanelCollapsed.value = false;
  toast.info('Give it a name in the Details tab, then save');
  void nextTick(() => queryResultsPanelRef.value?.focusDetailsName?.());
}

/*
 * Save. It takes nothing: the bar collects no note and no name.
 */
async function save() {
  if (isSavingVersion.value || !canSave.value) return;
  isSavingVersion.value = true;
  try {
    if (isScratch.value) {
      await saveScratch(queryName.value.trim() || 'Untitled query');
      return;
    }
    /*
     * A new version starts with no note. `versionComment` mirrors the note on
     * the version that is *loaded*, so carrying it over would caption the new
     * version with something written about a different one; the note is
     * written on its own row in Details once it exists.
     */
    versionComment.value = '';
    flushDraft();
    const savedVersion = await saveNewVersion();
    // Only once the version has landed: a failed save must leave the draft
    // exactly where it was, or the edits are gone with nothing to show for it.
    if (savedVersion) removeDraft();
  } catch (error) {
    // saveScratch has already said what went wrong; anything else would be
    // a second toast for one failure.
    console.error('[QueryWorkArea] Save failed', error);
  } finally {
    isSavingVersion.value = false;
  }
}

watch(
  () => [props.queryId, props.versionNumber] as const,
  ([id, version]) => {
    // Scratch owns the editor while it is selected; the saved loader must
    // not reset the body out from under it.
    if (isScratch.value) return;
    if (!id) {
      recordPane.cancel();
      if (!props.creationRequest) {
        resetDraftState();
        creationContext.value = null;
        queryState.value = 'creating';
      }
      return;
    }
    if (id === currentQueryId.value && version === selectedVersionNumber.value) {
      void recordPane.track(id, Promise.resolve());
      return;
    }
    void recordPane.track(id, loadQuery(id, version));
  },
  { immediate: true },
);


function resetDraftState() {
  queryName.value = '';
  queryDescription.value = '';
  versionComment.value = '';
  queryId.value = '';
  queryCreatedAt.value = null;
  queryAuthorship.value = { createdBy: null, modifiedAt: null, modifiedBy: null };
  currentQueryId.value = null;
  queryConcurrency.value = null;
  defaultBackend.value = NONE_BACKEND;
  selectedBackend.value = '';
  queryLibraryId.value = null;
  queryParents.value = [];
  currentVersion.value = null;
  selectedVersion.value = null;
  currentVersionNumberForDisplay.value = null;
  versionOptions.value = [];
  queryCode.value = '';
}

function beginCreate(request: QueryCreationRequest) {
  creationContext.value = {
    libraryId: request.libraryId,
    libraryName: request.libraryName,
  };
  resetDraftState();
  // A new query has no default of its own yet, so it starts on its library's.
  resolveRunBackend();
  loadError.value = null;
  queryLoading.value = false;
  queryState.value = 'creating';
  showResultsFocus.value = false;
  showArgumentsFocus.value = false;
  toast.info(`Drafting new query for ${request.libraryName}`);
}

function hydrateFromQuery(query: ApiQuery, options: { ifMatch?: string | null } = {}) {
  queryId.value = query.id;
  currentQueryId.value = query.id;
  queryCreatedAt.value = query.dateCreated ?? null;
  queryAuthorship.value = {
    createdBy: query.createdBy ?? null,
    modifiedAt: query.dateModified ?? null,
    modifiedBy: query.modifiedBy ?? null,
  };
  queryName.value = query.name;
  queryDescription.value = query.description ?? '';
  // The comment lives on the version, not the query; it is set for real once
  // the version content loads (useQueryVersions#loadVersionContent).
  versionComment.value = '';
  defaultBackend.value = query.defaultBackend ?? NONE_BACKEND;
  applyCurrentVersionLocalState(query.currentVersion ?? null);
  // versionOptions will be populated when we load the full version list
  versionOptions.value = [];
  queryConcurrency.value = options.ifMatch ?? queriesStore.concurrency[query.id] ?? null;
  queryLibraryId.value = Array.isArray(query.isPartOf) ? (query.isPartOf[0] ?? null) : null;
  queryParents.value = Array.isArray(query.isPartOf) ? query.isPartOf : [];
  // After the library is known: last pick, then this default, then the library's.
  resolveRunBackend();
}

/*
 * The library list and the backend list can arrive before or after the query.
 * When either arrives, or the query finishes loading, a run bar left empty, or
 * pointed at a backend deleted since, gets another chance to resolve.
 */
watch(
  [libraryDefaultBackend, () => availableBackends.value.length, queryLoading],
  () => {
    if (queryLoading.value) return;
    if (!selectedBackend.value || !isBackendAvailable(selectedBackend.value)) {
      resolveRunBackend();
    }
  },
);

/*
 * Another environment, or its default changed: the run bar starts again from
 * that environment's remembered pick and default.
 */
watch([runEnvironmentName, environmentDefaultBackend], () => {
  if (queryLoading.value) return;
  resolveRunBackend();
});

async function loadQuery(id: string, versionOverride?: number | null) {
  if (!id) {
    return;
  }
  queryLoading.value = true;
  hydratingVersion.value = true;
  loadError.value = null;
  try {
    const detail = await queriesStore.fetchQuery(id);
    creationContext.value = null;
    hydrateFromQuery(detail.query, { ifMatch: detail.ifMatch ?? null });

    if (detail.query.currentVersion) {
      try {
        const { targetVersion } = await loadVersionsForQuery(id, detail.query.currentVersion, {
          versionOverride,
          onInvalidOverride: () => emit('update:versionNumber', null),
        });

        if (!targetVersion) {
          console.error('[QueryWorkArea] Current version not found in versions list');
          toast.error('Current version not found');
          queryCode.value = '';
          versionComment.value = '';
        }
      } catch (versionError) {
        console.error('[QueryWorkArea] Failed to load query versions:', versionError);
        toast.error('Failed to load query versions');
      }
    } else {
      queryCode.value = '';
      versionComment.value = '';
    }

    queryState.value = 'active';

    /*
     * A draft outranks the saved version in the editor. It is what you
     * were last writing, and the whole reason it is kept in the browser is so
     * that coming back to the query means coming back to your work — the pill
     * and the sidebar dot say which of the two you are looking at.
     */
    const draft = draftsStore.draftFor(id);
    if (draft && typeof draft.body === 'string' && draft.body.trim().length > 0) {
      queryCode.value = draft.body;
      locallySavedAt.value = draft.updatedAt;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load query';
    console.error('[QueryWorkArea] Failed to load query:', {
      queryId: id,
      error: error,
      errorMessage: message,
      errorType: error instanceof Error ? error.constructor.name : typeof error,
      errorStack: error instanceof Error ? error.stack : undefined
    });
    loadError.value = message;
    toast.error(message);
    resetDraftState();
    queryState.value = 'creating';
    emit('query-load-failed');
  } finally {
    queryLoading.value = false;
    // One tick later, so the editor's own update from the hydration above has
    // already flushed and cannot be read back as a keystroke.
    void Promise.resolve().then(() => { hydratingVersion.value = false; });
  }
}

function toNullable(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function loadBackends() {
  await backendsStore.loadBackends();
}

// Functions

/*
 * There is no entity-level save any more, and no PATCH of a version from this
 * screen. A version is immutable: editing one in place contradicted the model
 * every other part of the app was already following. Edits accumulate in a
 * browser-local draft and Save turns them into the next version.
 */
/** Returns whether the version actually landed — Save needs to know. */
const saveNewVersion = async (): Promise<boolean> => {
  if (!queryId.value) {
    console.error('Cannot save: No query ID');
    toast.error('Cannot save: query not created yet');
    return false;
  }

  if (!queryCode.value.trim()) {
    console.error('Query code is required');
    toast.error('Query code is required');
    return false;
  }

  try {
    queryState.value = 'saving';

    const inputPolicies = inputPoliciesForSave();
    const result = await apiClient.createQueryVersion(queryId.value, {
      queryVersion: {
        queryString: queryCode.value.trim(),
        comment: versionComment.value.trim() || null,
      },
      ...(inputPolicies.length > 0 ? { inputPolicies } : {}),
    });

    // The new version's modes, before adopting it clears the pending edits.
    loadedSlotPolicies.value = slotPoliciesFromExpanded(result.data);
    const newVersion = result.data.queryVersion;
    const newVersionNumber = newVersion.version;
    // Local refs, the options list and the route, in one call — they used to
    // be set here and the route left out, which is design §7.1.
    adoptNewVersion(newVersion);

    queryConcurrency.value = result.etag;

    toast.success(`New version ${newVersionNumber} created successfully`);

    // Reset dirty state after successful save
    loadedVersionQueryString.value = queryCode.value.trim();
    resetDirtyState();

    queryState.value = 'active';
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create new version';
    console.error('Failed to create new version:', error);
    toast.error(message);
    queryState.value = 'active';
    return false;
  }
};

const handleFocusRequest = (tab: 'arguments' | 'results') => {
  if (tab === 'arguments') {
    showArgumentsFocus.value = true;
  } else {
    showResultsFocus.value = true;
  }
};

/*
 * Formatted in the browser, with the grammar the editor highlights with. The
 * API's `/format` calls the same formatter, so the two give the same text.
 */
const formatQueryCode = () => {
  if (!queryCode.value || queryCode.value.trim().length === 0) {
    toast.error('No code to format');
    return;
  }

  const result = formatCode(queryCode.value, 'application/sparql-query');
  if (!result) return;
  if ('error' in result) {
    toast.error(`Format failed: ${result.error}`);
    return;
  }
  queryCode.value = result.text;
  toast.success('Query formatted successfully');
};

/*
 * The query's own commands, registered for as long as this work area is
 * mounted — which is what makes "Save the query" exist while a query is open
 * and not exist while it is not, without a predicate that has to guess.
 *
 * Ctrl+Enter is bound twice on purpose: CodeMirror owns it while the cursor is
 * in the editor (`useExecuteKeymap`, which has to outrank the default keymap),
 * and this binding covers the rest of the screen. Both call `executeQuery`, so
 * there is still one implementation.
 */
useCommand([
  {
    id: 'query.run',
    title: 'Run the query',
    group: 'Run',
    keys: 'Mod+Enter',
    keywords: 'execute',
    when: () => !isExecuting.value,
    run: executeQuery,
  },
  {
    id: 'query.save',
    title: 'Save the query',
    group: 'Query',
    keys: 'Mod+s',
    keywords: 'version commit',
    when: () => canSave.value && !isSavingVersion.value,
    // An unnamed scratch cannot be saved silently; the bar's own Save asks for
    // a name the same way, so the shortcut lands in the same dialog.
    run: () => (needsName.value ? promptForNameInDetails() : save()),
  },
  {
    id: 'query.format',
    title: 'Format the query',
    group: 'Query',
    keys: 'Mod+Shift+f',
    keywords: 'pretty print indent',
    when: () => queryCode.value.trim().length > 0,
    run: formatQueryCode,
  },
]);

/*
 * The query's page tools, for an agent in this browser (WebMCP). They call the
 * same functions as the controls on this screen, so an agent's edit is a draft
 * like a typed one. See docs/design/webmcp.md.
 */
usePageTools([
  ...editorTools({
    area: 'query',
    noun: 'query',
    language: 'SPARQL',
    getText: () => queryCode.value,
    setText: applyEditedQueryCode,
    details: {
      getName: () => queryName.value,
      setName: (name) => { queryName.value = name; },
      getDescription: () => queryDescription.value,
      setDescription: (description) => { queryDescription.value = description; },
    },
    run: {
      start: async () => {
        lastRunError.value = null;
        await executeQuery();
        if (askingEmptyRun.value) {
          lastRunError.value = 'The query reads graphs and none is chosen. Choose graphs in the run bar, or run it with no graphs from the screen';
        }
      },
      result: () => summarizeResult(executionResult.value ?? {}),
      error: () => lastRunError.value,
      disabledReason: () => {
        if (isExecuting.value) return 'A run is already in progress';
        if (!queryCode.value.trim()) return 'The query has no text';
        return null;
      },
    },
    save: {
      start: save,
      canSave: () => canSave.value && !isSavingVersion.value,
      needsName: () => needsName.value,
    },
    discard: {
      start: discardDraft,
      hasDraft: () => !isScratch.value && editCount.value > 0,
    },
    targets: {
      editor: '#query-editor .cm-editor, .cm-editor',
      run: '[data-testid="run-bar-run"]',
      save: '[data-testid="save"]',
      name: '[data-testid="details-name"]',
      discard: '[data-testid="discard-draft"]',
    },
  }),
  {
    name: 'query.format',
    title: 'Format query',
    description: 'Format the SPARQL text of the open query.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    target: () => '[data-testid="format-query"]',
    execute: () => {
      if (!queryCode.value.trim()) throw new PageToolError('The query has no text');
      formatQueryCode();
      return { ok: true };
    },
  },
  {
    name: 'query.setBackend',
    title: 'Choose backend',
    description: 'Choose the backend the open query runs against. Ids come from backends.list.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1 } },
      required: ['id'],
      additionalProperties: false,
    },
    target: () => '[data-testid="run-bar-backend"]',
    execute: (input) => {
      const id = String(input.id);
      if (!availableBackends.value.some((backend) => backend.id === id)) {
        throw new PageToolError('No backend has that id; call backends.list');
      }
      pickRunBackend(id);
      return { ok: true, backend: selectedBackend.value };
    },
  },
  {
    name: 'query.setArguments',
    title: 'Set arguments',
    description: 'Set the values of the parameters the query declares, as shown in its Arguments tab. Each entry of arguments is a SPARQL Results JSON document for one VALUES clause, matched by head.vars. limits and offsets set LIMIT 000n and OFFSET 000n parameters by name.',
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
    target: () => '[data-testid="run-bar-arguments"], [data-testid="run-bar-inputs"]',
    execute: (input) => {
      type ArgumentInput = { head: { vars: string[] }; results: { bindings: Record<string, ArgumentRow['values'][string]>[] } };
      type ScalarInput = { name: string; value: number };
      const tuples = ((input.arguments ?? []) as ArgumentInput[]).map((argument) => {
        const variables = argument.head.vars.map((name) => name.replace(/^[?$]/, ''));
        return {
          tupleSignature: tupleSignature(variables),
          variables,
          rows: argument.results.bindings.map((values) => ({ values })),
        };
      });
      const scalars = [
        ...((input.limits ?? []) as ScalarInput[]).map((entry) => ({ parameterKind: 'limit' as const, parameterName: entry.name, numericValue: entry.value })),
        ...((input.offsets ?? []) as ScalarInput[]).map((entry) => ({ parameterKind: 'offset' as const, parameterName: entry.name, numericValue: entry.value })),
      ];
      const sameClause = (a: string[], b: string[]) => [...a].sort().join('|') === [...b].sort().join('|');
      const keptTuples = argumentSetsComposable.tupleBindings.value.filter(
        (binding) => !tuples.some((next) => sameClause(next.variables, binding.variables ?? binding.tupleSignature.split('|'))),
      );
      const keptScalars = argumentSetsComposable.scalarBindings.value.filter(
        (binding) => !scalars.some((next) => next.parameterKind === binding.parameterKind && next.parameterName === binding.parameterName),
      );
      const body = { tupleBindings: [...keptTuples, ...tuples], scalarBindings: [...keptScalars, ...scalars] };
      if (argumentSetsComposable.selection.value.kind === 'none') {
        if (!argumentSetsComposable.createScratch(undefined, body)) {
          throw new PageToolError('Arguments cannot be set until the query has loaded');
        }
      } else {
        argumentSetsComposable.tupleBindings.value = body.tupleBindings;
        argumentSetsComposable.scalarBindings.value = body.scalarBindings;
        argumentSetsComposable.persistLocal();
      }
      return { ok: true, clauses: body.tupleBindings.length, scalars: body.scalarBindings.length };
    },
  },
]);

useScreenReport(() => ({
  kind: 'query',
  id: isScratch.value ? (props.scratchId ?? null) : (queryId.value || null),
  name: queryName.value,
  description: queryDescription.value || null,
  state: isScratch.value ? 'scratch' : (editCount.value > 0 ? 'draft' : 'saved'),
  version: selectedVersionNumber.value ?? null,
  text: boundedText(queryCode.value)?.text ?? null,
  textTruncated: boundedText(queryCode.value)?.truncated ?? false,
  queryType: queryTypeLabel.value ?? null,
  validationError: validationError.value ?? null,
  inputs: detectedInputs.value ?? null,
  backend: selectedBackend.value || null,
  canSave: canSave.value,
  running: isExecuting.value,
  lastError: lastRunError.value,
  lastResult: executionResult.value ? summarizeResult({ ...executionResult.value, structured: executionResult.value.structured }) : null,
}));

const copyQueryId = async () => {
  if (!queryId.value) {
    console.error('[QueryWorkArea] Cannot copy: queryId is empty');
    toast.error('Cannot copy: Query ID is empty');
    return;
  }

  try {
    await navigator.clipboard.writeText(queryId.value);
    toast.success('Query ID Copied');
  } catch (err) {
    console.error('[QueryWorkArea] Failed to copy query ID:', err);
    toast.error(`Failed to copy Query ID: ${err instanceof Error ? err.message : 'Unknown error'}`);
  }
};

const copyQueryVersionId = async () => {
  if (!selectedVersion.value) {
    toast.error('No version ID available');
    return;
  }

  try {
    await navigator.clipboard.writeText(selectedVersion.value);
    toast.success('Query Version ID Copied');
  } catch (err) {
    console.error('[QueryWorkArea] Failed to copy query version ID:', err);
    toast.error(`Failed to copy Query Version ID: ${err instanceof Error ? err.message : 'Unknown error'}`);
  }
};

/*
 * Diff shows the comparison in the editor pop-out, over the editor rather than
 * beside it: two versions side by side need the width, and the editor stays
 * mounted underneath so coming back is the same document, not a fresh copy of
 * its text. Pressing it again goes back to the editor without closing the
 * pop-out.
 */
const handleDiffToggle = async () => {
  if (!diffPlan.value) {
    return;
  }

  if (showDiff.value) {
    showDiff.value = false;
    return;
  }

  await toggleDiff();
  editorExpansion.expand(QUERY_EDITOR_REGION);
};

/*
 * Diff a version against current, from its row on the Details tab.
 *
 * No picker: the comparison a version list is asking about is "what changed
 * between this and what callers get", so the row names the left-hand side and
 * `current` is always the right. It enlarges the editor, which is where the
 * diff view lives.
 */
const compareVersionWithCurrent = async (versionId: string) => {
  if (!currentVersion.value || versionId === currentVersion.value) return;

  diffLeftVersion.value = versionId;
  diffRightVersion.value = currentVersion.value;
  showDiff.value = true;
  await loadDiffVersions();
  editorExpansion.expand(QUERY_EDITOR_REGION);
};

/*
 * Delete was a console.log behind a dropdown nobody could reach twice. It has
 * to work now: removing the metadata panel took away the only other route to
 * it, and a query you cannot delete is a query you cannot undo creating.
 *
 * Confirmed rather than immediate, because unlike everything else on this
 * screen it is not held in the browser first — it goes straight to the server
 * and takes every version with it.
 */
const isDeleting = ref(false);

/* Confirmed in the Details footer before it gets here. */
const confirmDeleteQuery = async () => {
  const id = queryId.value;
  if (!id) return;
  isDeleting.value = true;
  try {
    await queriesStore.deleteQuery(id);
    // Any browser draft for it is now orphaned; leaving it would put a draft
    // dot beside a query that no longer exists. The same goes for its last
    // run, which is a result for a query nothing can open.
    removeDraft();
    forgetLastRun(runCacheKey('query', id));
    toast.success('Query deleted');
    emit('query-deleted', id);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete query';
    console.error('[QueryWorkArea] Failed to delete query:', error);
    toast.error(message);
  } finally {
    isDeleting.value = false;
  }
};

// Watch the format type for changes and auto-select appropriate media type
watch(formatQueryType, (newQueryType) => {
  if (!newQueryType) {
    return;
  }

  // Auto-select N-Triples for graph queries (CONSTRUCT/DESCRIBE)
  if (isGraphQueryType(newQueryType)) {
    selectedMediaType.value = OUTPUT_MEDIA_TYPES.N_TRIPLES;
  }
  // Auto-select SPARQL JSON for tabular queries (SELECT/ASK). CSV has no term
  // types, so the viewer would have to guess IRIs and drop datatypes (#196).
  else if (isResultSetQueryType(newQueryType)) {
    selectedMediaType.value = OUTPUT_MEDIA_TYPES.JSON;
  }
  // An update runs as a plain write by default. RDF Patch stays on offer as a
  // preview of the change, derived without writing (#290).
  else if (isUpdateQueryType(newQueryType)) {
    selectedMediaType.value = UPDATE_RESULT_MEDIA_TYPE;
  }
});


// Focus mode state
const showResultsFocus = ref(false);
const showArgumentsFocus = ref(false);

// Event listeners
onMounted(() => {
  loadBackends();

  /*
   * The set has to be loaded before it can be selected, and it may be one made
   * elsewhere in the library — which is exactly what that listing now offers.
   */
  void (async () => {
    const setId = props.preselectArgumentSetId;
    if (!setId) return;
    await argumentSetsComposable.loadArgumentSets();
    await argumentSetsComposable.selectSet(setId);
    showArgumentsTab();
  })();
});

/*
 * Then the browser default, for a saved query opened with no `?argumentSet=`.
 * On the id the argument sets key on, and registered after them, so it runs
 * after their watcher has cleared the previous query's selection. `queryId` is
 * `''` for a scratch query, which has no default.
 */
/*
 * Values from a share link, as a scratch set — once the query has an id to file
 * it under. A saved query has none until it has loaded, so this waits for it
 * rather than running on mount. Registered after the argument sets' own
 * watcher, so their clearing of the previous selection runs first.
 */
watch(
  () => [props.sharedArguments, queryId.value, props.scratchId] as const,
  () => {
    const shared = props.sharedArguments;
    if (!shared) return;
    if (!argumentSetsComposable.createScratch('Shared arguments', shared)) return;
    emit('shared-arguments-consumed');
    showArgumentsTab();
  },
  { immediate: true },
);

const browserDefaults = useBrowserDefaults();
watch(queryId, (id) => {
  // A share link's values outrank the browser default, as `?argumentSet=` does.
  if (!id || props.preselectArgumentSetId || props.sharedArguments) return;
  argumentDefaultPending.value = true;
  void browserDefaults.applyArgumentSet('query', id, argumentSetsComposable)
    .catch(() => false)
    .finally(() => { if (queryId.value === id) argumentDefaultPending.value = false; });
}, { immediate: true });

onUnmounted(() => {
  flushScratch();
});
</script>

<style scoped>
.query-work-area {
  display: flex;
  height: 100%;
  min-height: 100%;
  background: var(--surface-raised);
  position: relative;
  overflow: hidden;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
}

/* Left Panel */
.left-panel {
  display: flex;
  flex-direction: column;
  background: var(--surface);
  overflow-x: hidden;
  overflow-y: hidden;
  min-height: 0;
  position: relative;
  transition: width 0.3s ease;
  flex-shrink: 0;
  will-change: width;
}

/* Disable transition while actively resizing for immediate feedback */
.left-panel.resizing {
  transition: none;
}

/* Right Panel */
.right-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  overflow: hidden;
  min-width: 48px;
  transition: flex 0.3s ease, min-width 0.3s ease;
}

.right-panel.collapsed {
  flex: 0 0 48px;
  max-width: 48px;
}

/* Vertical Resizer (between left and right panels) */
.vertical-resizer {
  width: 8px;
  background: var(--surface-raised);
  cursor: col-resize;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.3s ease, width 0.3s ease;
}

.vertical-resizer.hidden {
  opacity: 0;
  width: 0;
  pointer-events: none;
}

.vertical-resizer:hover {
  background: var(--action);
}

.vertical-resizer .resizer-handle {
  width: 2px;
  height: 40px;
  background: var(--gray-600);
  border-radius: var(--radius-sm);
  pointer-events: none;
}

.vertical-resizer:hover .resizer-handle {
  background: var(--surface);
}

/* Editor Section */
.editor-section {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* Argument Groups (Limit, Offset, InputTuple) */
/*
 * The outputs block in focus mode. Its six classes were written in the template
 * and styled nowhere — three existed only in `SparqlEditorPanel`'s scoped
 * block, which cannot reach here — so the block rendered as bare text between
 * two styled panels. See `test/components/styledClasses.test.ts`.
 */
.outputs-section {
  margin-bottom: var(--space-6);
  padding: var(--space-5);
  background: var(--surface-subtle);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
}

.outputs-header {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

.outputs-count {
  min-width: var(--control-h-sm);
  padding: 0 var(--space-2);
  border-radius: var(--radius-full);
  background: var(--surface-raised);
  color: var(--ink-muted);
  font-size: var(--text-micro);
  text-align: center;
}

.outputs-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--grid-gap);
}

.output-badge {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink-secondary);
  font-family: var(--font-mono);
  font-size: var(--text-label);
}

.argument-group {
  margin-bottom: var(--space-6);
  padding: var(--space-5);
  background: var(--surface-subtle);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
}

.argument-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: var(--space-4);
}

.argument-group-type {
  font-size: var(--text-label);
  color: var(--ink-muted);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  background: var(--surface-raised);
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-sm);
}

.btn-add-tuple-row {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: var(--space-1) var(--space-4);
  font-size: var(--text-label);
  font-weight: 500;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: all 0.2s;
}

.btn-add-tuple-row:hover {
  background: var(--action);
  color: var(--action-fg);
  border-color: var(--action);
}

/* Tuple Variables Header */
.tuple-variables-header {
  display: flex;
  gap: 8px;
  margin-bottom: var(--space-3);
  padding: 0 var(--space-4);
}

.tuple-var-label {
  flex: 1;
  font-size: var(--text-label);
  font-weight: 600;
  color: var(--ink-muted);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.var-nodekind-badge {
  font-size: var(--text-label);
  font-weight: var(--weight-semibold);
  color: var(--action);
  background: var(--action-surface);
  padding: var(--space-1) var(--space-4);
  border-radius: var(--radius-full);
  text-transform: uppercase;
  letter-spacing: 0.02em;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
}

.var-nodekind-badge.var-literal {
  color: var(--violet-500);
  background: var(--violet-50);
}

.var-datatype-badge {
  font-size: var(--text-label);
  font-weight: var(--weight-semibold);
  color: var(--ink-muted);
  background: var(--surface-raised);
  padding: var(--space-1) var(--space-4);
  border-radius: var(--radius-full);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
}

/* Tuple Rows */
.argument-tuple-row {
  display: flex;
  gap: 8px;
  margin-bottom: var(--space-3);
}

.argument-tuple-row:last-child {
  margin-bottom: 0;
}

.argument-input {
  flex: 1;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-body);
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  transition: border-color 0.2s;
}

.argument-input:focus {
  outline: none;
  border-color: var(--action);
  box-shadow: 0 0 0 2px rgba(13, 110, 253, 0.1);
}

.argument-input::placeholder {
  color: var(--ink-muted);
}

.btn-tuple-action {
  flex-shrink: 0;
  width: var(--control-h);
  height: var(--control-h);
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
}

.btn-tuple-action:hover {
  background: var(--danger);
  color: var(--danger-fg);
  border-color: var(--danger);
}

/*
 * A row, not the primitive's panel: a glyph and a sentence on one line, and the
 * focus overlay restyles both below. Named for the pane it stands in so the
 * primitive's own class means the primitive.
 */
.arguments-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: var(--space-7);
  color: var(--ink-muted);
  font-size: var(--text-body-lg);
}

.arguments-empty-icon {
  opacity: 0.5;
}

/* Focus Mode Overlay */
.focus-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  /* No backdrop-filter: blurring the full viewport halves the frame rate of
     the open animation. See tests/e2e/perf/ablation.spec.ts. */
  background: rgba(0, 0, 0, 0.72);
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 5vh 5vw;
  animation: fadeIn 0.12s ease-out;
}

@keyframes fadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.focus-container {
  width: 100%;
  height: 100%;
  background: var(--surface);
  border-radius: var(--radius-xl);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: slideUp 0.15s ease-out;
}

@keyframes slideUp {
  from {
    transform: translateY(20px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

.focus-content {
  flex: 1;
  overflow: auto;
  background: var(--surface);
}

.focus-content-editor :deep(.cm-editor) {
  height: 100%;
  font-size: var(--text-code);
}

.focus-content-editor :deep(.cm-scroller) {
  overflow: auto;
}

.focus-content-editor :deep(.cm-content) {
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  padding: var(--space-6);
}

/* Focus mode scrollbar */
.focus-content::-webkit-scrollbar {
  width: 12px;
  height: 12px;
}

.focus-content::-webkit-scrollbar-track {
  background: var(--surface-subtle);
}

.focus-content::-webkit-scrollbar-thumb {
  background: var(--surface-raised);
  border-radius: var(--radius-panel);
  border: 3px solid var(--border-subtle);
}

.focus-content::-webkit-scrollbar-thumb:hover {
  background: var(--gray-500);
}

/* Arguments Content in Focus Mode */
.arguments-content-focus {
  padding: var(--space-7);
  overflow-y: auto;
  height: 100%;
}

.arguments-content-focus .argument-group {
  margin-bottom: var(--space-6);
  padding: var(--space-6);
}

.arguments-content-focus .argument-group-header {
  margin-bottom: var(--space-5);
}

.arguments-content-focus .argument-group-label {
  font-size: var(--text-body-lg);
}

.arguments-content-focus .argument-group-type {
  font-size: var(--text-body);
}

.arguments-content-focus .tuple-var-label {
  font-size: var(--text-body);
}

.arguments-content-focus .argument-input {
  font-size: var(--text-body-lg);
  padding: var(--space-4) var(--space-5);
}

.arguments-content-focus .btn-tuple-action {
  width: var(--control-h-lg);
  height: var(--control-h-lg);
}

.arguments-content-focus .btn-add-tuple-row {
  padding: var(--space-2) var(--space-4);
  font-size: var(--text-body);
}

.arguments-content-focus .arguments-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: var(--space-9);
  color: var(--ink-muted);
  font-size: var(--text-body);
}

/* Dropdown menu item icons */
:deep(.lucide-icon) {
  flex-shrink: 0;
}
</style>
