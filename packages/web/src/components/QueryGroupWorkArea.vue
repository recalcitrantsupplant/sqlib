<template>
  <!--
    An instance of the canvas archetype — toolbar → surface → rail — rather than
    a layout of its own (design system §6, issue #39). The split, the positioned
    graph box, the empty state and the Vue Flow chrome all belong to the shell
    now; what is left here is what only a query group has.
  -->
  <CanvasShell
    ref="canvasShellRef"
    class="querygroup-work-area"
    :main-width-percent="leftPanelWidth"
    :empty="canvasIsEmpty"
  >
    <template #toolbar>
      <!--
        The same bar the query screen carries, and for the same reason: a group
        is a versioned entity, so "save" is "save the next version", and the
        name is read-only here because it has one editor — the Details tab.
        Format and Diff are off (a canvas has neither) and so is ⋮ (Delete,
        Clone and Move already live in the canvas toolbar's own menu).
      -->
      <SaveBar
        :title="queryGroupName"
        noun="group"
        :is-scratch="isScratch"
        :pin-id="queryGroupId ?? null"
        :current-version-number="currentVersionNumberForDisplay"
        :edit-count="unsavedEditCount"
        :saving="isSavingVersion || isSaving"
        :can-save="canSave"
        :needs-name="needsName"
        :show-format="false"
        :show-diff="false"
        :show-more="false"
        @save="save"
        @discard="discardEdits"
        @needs-name="promptForNameInDetails"
      >
        <template #status>
          <!-- What stops this group from running, counted before Save or Run
               finds it. A click goes to the first one. -->
          <button
            v-if="issueCounts.errors + issueCounts.warnings > 0"
            type="button"
            class="issue-count"
            :class="issueCounts.errors > 0 ? 'has-errors' : 'has-warnings'"
            data-testid="canvas-issue-count"
            :title="issueCountTitle"
            @click="focusFirstIssue"
          >
            {{ issueCountText }}
          </button>
        </template>
      </SaveBar>

      <!--
        The run, as one sentence (design 3b).

        A group has no "against" clause: every execution node names its own
        backend in the Editor tab, and a run that finds a node without one
        names that node in its error. The output format is per node too. What
        is left is the group's own: what it runs *with*, and what the recipe
        can be kept as.
      -->
      <RunBar
        :running="isExecuting"
        :run-title="runTitle"
        :inputs="runInputs"
        :create-targets="['benchmark', 'test']"
        :create-disabled-reason="createDisabledReason"
        :creating="creatingFromRecipe"
        recipe-noun="arguments"
        @run="runGroup"
        @pick="showArgumentsTab"
        @create="createFromRecipe"
      />

      <VersionToolbar
        title="Query Group Canvas"
        :version-options="versionOptions"
        :selected-version="selectedVersion"
        :version-id="selectedVersionId"
        :is-new-entity="isNewQueryGroup"
        :is-saving="isSaving"
        :is-loading="isLoading"
        save-label="Save New Version"
        save-title="Save Query Group as New Version"
        save-new-version-label="Overwrite Current Version"
        :show-format-button="false"
        :hide-focus-button="true"
        :hide-save-buttons="true"
        :hide-version-selector="true"
        @update:selectedVersion="handleSelectedVersionChange"
        @save="saveNewVersion"
        @clone="requestCloneQueryGroup"
        @move="requestMoveQueryGroup"
        @copy-version-id="copyQueryGroupVersionId"
      />
    </template>

    <VueFlow
      ref="vueFlowRef"
      v-model:nodes="nodes"
      v-model:edges="edges"
      :node-types="nodeTypes"
      :edge-types="edgeTypes"
      :default-viewport="{ zoom: 1 }"
      :min-zoom="0.2"
      :max-zoom="4"
      fit-view-on-init
      class="vue-flow-container"
      @connect="onConnect"
      @node-click="onNodeClick"
      @edge-click="onEdgeClick"
      @pane-click="onPaneClick"
      @node-context-menu="onNodeContextMenu"
      @node-drag-start="dropStaleEdgeRoutes"
      @nodes-change="onNodesChange"
    >
      <Background :pattern-color="graphPattern" :gap="16" />
      <!-- Undo and redo sit with the zoom controls: the add-node toolbar is
           kept clear of the nodes, and a wider one would cover the Start node. -->
      <Controls>
        <ControlButton
          :disabled="!canUndo"
          title="Undo (Ctrl+Z / Cmd+Z)"
          aria-label="Undo"
          data-testid="canvas-undo"
          @click="undoCanvas"
        >
          <Undo2 :size="12" />
        </ControlButton>
        <ControlButton
          :disabled="!canRedo"
          title="Redo (Ctrl+Shift+Z / Cmd+Shift+Z)"
          aria-label="Redo"
          data-testid="canvas-redo"
          @click="redoCanvas"
        >
          <Redo2 :size="12" />
        </ControlButton>
      </Controls>
    </VueFlow>

    <template #empty>
      <EmptyState
        boxed
        size="sm"
        title="This group has no steps yet"
        description="Add a query node to get started, then draw an edge to chain it."
      >
        <template #actions>
          <button class="btn-add-node" type="button" @click="addQueryNode">Add your first query</button>
          <!--
            The templates beside it.
            A blank canvas asks two questions - what goes in the first box, and
            what the group is going to look like - and the button on the left
            only answers the first. Each of these draws a whole Start-to-End
            shape, leaving the author with steps to fill in rather than wiring
            to work out.
          -->
          <button
            v-for="template in CANVAS_TEMPLATES"
            :key="template.id"
            class="btn-add-node btn-template"
            type="button"
            :title="template.description"
            @click="startFromTemplate(template)"
          >
            {{ template.label }}
          </button>
        </template>
      </EmptyState>
    </template>

    <template #overlay>
      <!-- Node context menu. Start and end nodes are structural, so they
           offer no actions and never open one. -->
      <div
        v-if="nodeContextMenu"
        class="node-context-menu"
        :style="{ left: `${nodeContextMenu.x}px`, top: `${nodeContextMenu.y}px` }"
      >
        <button type="button" class="node-context-item" @click="duplicateContextNode">
          <Copy :size="14" />
          Duplicate
        </button>
        <button type="button" class="node-context-item node-context-item-danger" @click="deleteContextNode">
          <Trash2 :size="14" />
          Delete
        </button>
      </div>

      <!-- Add Node Toolbar -->
      <div ref="addNodeToolbarRef" class="add-node-toolbar">
        <!--
          "Add step" is the linear-chain shortcut and the four beside it are the
          DAG's own vocabulary, so it sits first and apart: from the selected
          node it adds the next one *and* the edge, which is what building a
          chain actually is. Its title carries the reason it is off rather than
          leaving a greyed button unexplained.
        -->
        <button
          class="btn-add-node btn-add-step"
          type="button"
          :disabled="addStepDisabledReason !== null"
          :title="addStepDisabledReason ?? addStepTitle"
          @click="addStep"
        >
          <span>Add step</span>
        </button>
        <span class="add-node-divider" aria-hidden="true"></span>
        <button class="btn-add-node" @click="addQueryNode" title="Add Query Node">
          <span>Query</span>
        </button>
        <button class="btn-add-node" @click="addDynamicQueryNode" title="Add Dynamic Query Node">
          <span>Dynamic Query</span>
        </button>
        <button class="btn-add-node" @click="addRulesetNode" title="Add Ruleset Node">
          <span>Ruleset</span>
        </button>
        <button class="btn-add-node" @click="addPatchNode" title="Add Patch Node (derives what an update would change)">
          <span>Patch</span>
        </button>
        <!-- Tidy up runs the last layout you picked; the caret picks a
             different one. Which arrangement reads best depends on the
             graph, so the choice belongs to the user, not to a default. -->
        <div class="tidy-control">
          <button
            class="btn-add-node btn-tidy"
            :disabled="nodes.length === 0"
            :title="`Arrange nodes: ${activeLayoutPreset.label}`"
            @click="autoLayoutCanvas()"
          >
            <span>Tidy up</span>
          </button>
          <button
            class="btn-add-node btn-tidy-caret"
            type="button"
            :disabled="nodes.length === 0"
            title="Choose a layout"
            aria-haspopup="menu"
            :aria-expanded="layoutMenuOpen"
            @click="layoutMenuOpen = !layoutMenuOpen"
          >
            <ChevronDown :size="12" />
          </button>
          <div v-if="layoutMenuOpen" class="layout-menu" role="menu">
            <button
              v-for="preset in layoutPresets"
              :key="preset.id"
              type="button"
              class="layout-menu-item"
              :class="{ 'layout-menu-item-active': preset.id === layoutPresetId }"
              role="menuitemradio"
              :aria-checked="preset.id === layoutPresetId"
              @click="autoLayoutCanvas(preset.id)"
            >
              <span class="layout-menu-label">{{ preset.label }}</span>
              <span class="layout-menu-hint">{{ preset.hint }}</span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <template #separator>
      <div
        class="vertical-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the inspector panel"
        title="Drag to resize · double-click to reset"
        @mousedown="startVerticalResize"
        @dblclick="resetPanelWidth"
      >
        <div class="resizer-handle"></div>
      </div>
    </template>

    <!--
      The same inspector the query screen carries: Details, Arguments, Results,
      plus the canvas-object Editor, which is the one tab only a group has.
    -->
    <template #rail>
      <div class="right-panel">
        <InspectorPanel v-model:active-tab="activeResultsTab" :tabs="inspectorTabs">
          <template #details>
            <EntityDetailsPanel
              ref="detailsPanelRef"
              v-bind="detailsProps"
              @update:name="queryGroupName = $event"
              @update:description="queryGroupDescription = $event"
              @select-version="handleSelectedVersionChange"
              @set-current-version="setCurrentVersion"
              @annotate-version="annotateVersion"
              @compare-version="compareVersion"
              @copy-id="copyQueryGroupId"
              @delete="deleteQueryGroup"
            />
          </template>

          <!-- Editor Tab -->
          <template #editor>
            <div class="tab-pane">
              <div class="editor-content">
                <CanvasObjectEditor
                  :selection="selectedCanvasDetail"
                  :validation-issues="selectedValidationIssues"
                  :start-tuples="inputTuples"
                  :backend-options="availableBackendObjects"
                  :query-default-backend="queryDefaultBackend"
                  :library-default-backend="libraryDefaultBackend"
                  :query-options="queryAssignmentOptions.options.value"
                  :query-options-loading="queryAssignmentOptions.loading.value"
                  :query-options-error="queryAssignmentOptions.error.value"
                  :flow-type-options="edgeFlowTypeOptions"
                  :io-entities="currentGraphState.ioEntities"
                  :graph-nodes="currentGraphState.nodes"
                  :iri-map="currentGraphState.iriMap"
                  :tuple-members="currentGraphState.tupleMembers"
                  :variables="currentGraphState.variables"
                  :unbound-inputs="unboundInputTuples"
                  @expose-input="exposeAsGroupInput"
                  @add-tuple="addTuple"
                  @remove-tuple="removeTuple"
                  @add-variable="addVariable"
                  @remove-variable="removeVariable"
                  @update-variable="updateTupleVariable"
                  @save-start-tuples="saveStartInputs"
                  @add-start-data-graph="addStartDataGraphInput"
                  @remove-start-data-graph="removeStartDataGraphInput"
                  @assign-query="handleAssignQuery"
                  @request-ruleset-assignment="handleRequestRuleSetAssignment"
                  @add-query-id-input="addQueryIdInputToNode"
                  @update-node-label="({ nodeId, label }) => updateNodeLabel(nodeId, label)"
                  @update-node-backend="({ nodeId, backendId }) => updateNodeBackend(nodeId, backendId)"
                  @update-node-media-type="({ nodeId, mediaType }) => updateNodeMediaType(nodeId, mediaType)"
                  @update-edge-flow-type="({ edgeId, flowType }) => updateEdgeFlowType(edgeId, flowType as GraphEdgeState['flowType'])"
                  @update-edge-when-empty="({ edgeId, whenEmpty }) => updateEdgeWhenEmpty(edgeId, whenEmpty)"
                  @update-edge-variable-mappings="({ edgeId, variableMappings }) => updateEdgeVariableMappings(edgeId, variableMappings)"
                  @update-edge-source-output="({ edgeId, sourceOutputId }) => updateEdgeSourceOutput(edgeId, sourceOutputId)"
                  @update-edge-target-input="({ edgeId, targetInputId }) => updateEdgeTargetInput(edgeId, targetInputId)"
                  @update-io-name="({ entityId, name }) => updateIoEntityName(entityId, name)"
                  @update-io-description="({ entityId, description }) => updateIoEntityDescription(entityId, description)"
                  @select-io-entity="handleSelectIoEntity"
                  @delete-node="handleDeleteNode"
                  @delete-edge="handleDeleteEdge"
                />
              </div>
            </div>
          </template>

          <!-- Arguments Tab -->
          <template #arguments>
            <QueryGroupArgumentsPanel
              :group-id="queryGroupId"
              :start-tuples="inputTuples"
              :argument-sets-composable="argumentSetsState"
              :limit-parameters="versions.pageParameters.value.limitParameters"
              :offset-parameters="versions.pageParameters.value.offsetParameters"
              :data-graph-ports="startDataGraphInputPorts"
              :data-graph-options="dataGraphOptions"
              v-model:data-graphs="groupDataGraphs"
            >
              <div v-if="allValidationIssues.length" class="validation-issues-panel">
                <p class="validation-issues-title">
                  {{ blockingIssues.length ? 'Validation errors detected' : 'Validation warnings' }}
                </p>
                <ul class="validation-issues-list">
                  <li
                    v-for="(issue, index) in allValidationIssues"
                    :key="`${issue.level}-${index}-${issue.message}`"
                    :class="['validation-issue', issue.level, { 'is-locatable': !!canvasValidation.resolveTarget(issue) }]"
                  >
                    <button
                      v-if="canvasValidation.resolveTarget(issue)"
                      type="button"
                      class="validation-issue-link"
                      :title="`Show on canvas`"
                      @click="focusValidationIssue(issue)"
                    >
                      <strong>{{ issue.level === 'error' ? 'Error' : 'Warning' }}:</strong>
                      <span>{{ issue.message }}</span>
                    </button>
                    <template v-else>
                      <strong>{{ issue.level === 'error' ? 'Error' : 'Warning' }}:</strong>
                      <span>{{ issue.message }}</span>
                    </template>
                    <span v-if="issue.code" class="validation-issue-code">{{ issue.code }}</span>
                  </li>
                </ul>
                <p v-if="graphLevelIssues.length" class="validation-issues-note">
                  {{ graphLevelIssues.length }} issue(s) apply to the group as a whole and have no
                  element to highlight.
                </p>
              </div>
            </QueryGroupArgumentsPanel>
          </template>

          <!-- Results Tab -->
          <template #results>
            <div class="tab-pane">
              <div class="results-content">
                <!-- The three states the viewer cannot describe for itself, in the
                     shared empty-state chrome rather than three hand-drawn cards.
                     Padded here rather than by `.results-content`, which carries
                     none so that the viewer's bars reach the panel edges. -->
                <div
                  v-if="isExecuting || executionError || (requiresBackend && availableBackends.length === 0)"
                  class="results-empty"
                >
                  <EmptyState
                    v-if="isExecuting"
                    title="Executing query group…"
                    description="The latest results will appear here shortly."
                  />
                  <EmptyState
                    v-else-if="executionError"
                    title="Execution failed"
                    :description="executionError"
                  />
                  <EmptyState
                    v-else
                    title="No backend available"
                    description="Add an execution node with a backend before running the query group."
                  />
                </div>
                <template v-else>
                  <!-- Which result is on show: the group's, or one node's from
                       the same run. Clicking a node on the canvas while this tab
                       is open picks that node too. -->
                  <label v-if="nodeResultOptions.length > 0" class="result-source" data-testid="result-source">
                    <span class="result-source-label">Showing</span>
                    <select v-model="resultSourceId" data-testid="result-source-select">
                      <option :value="GROUP_RESULT">Group result</option>
                      <option v-for="option in nodeResultOptions" :key="option.id" :value="option.id">
                        {{ option.label }}
                      </option>
                    </select>
                  </label>
                  <!-- Keyed by the source: the table keeps its columns and
                       paging per mount, and a node's result is a new table. -->
                  <QueryResultsViewer
                    :key="resultSourceId || 'group'"
                    :results="shownResultJson"
                    :raw-content="shownResult.raw"
                    :content-type="shownResult.contentType"
                    :loading="isExecuting"
                    :error="executionError"
                    :executed-at="null"
                  />
                </template>
              </div>
            </div>
          </template>

          <!-- Code Tab -->
          <template #code>
            <CodeSnippetPanel
              :variants="codeVariants"
              :default-variant-id="codeDefaultVariantId"
              :unavailable="codeUnavailable"
              :call-arguments="codeArguments"
              arguments-hint="Edit values in the Arguments tab — the snippet follows."
            />
          </template>

          <!-- Tests Tab: the Tests section, filtered to this group -->
          <template #tests>
            <div class="tab-pane scrollable">
              <SubjectTestsPanel
                v-if="testSubjectId"
                :subject-id="testSubjectId"
                subject-noun="group"
                @open="(testId) => emit('open-entity', { type: 'test', id: testId })"
              />
            </div>
          </template>
        </InspectorPanel>
      </div>
    </template>
  </CanvasShell>

  <!--
    The dialogs are roots of their own rather than children of the shell: each
    teleports to the body when it opens, so nesting them inside the layout said
    something about where they appear that was never true.

    There is no Edit-details dialog any more. Name and description are the
    Details tab's two fields, and they save as you type; a dialog that edits
    the same two fields is a second copy that can disagree with the first.
  -->

  <!-- Ruleset Selector Dialog -->
  <QueryGroupTransferDialog
    v-model:open="transferDialogOpen"
    :mode="transferMode"
    :group-name="queryGroupName"
    :current-library-id="queryGroupLibraryId"
    :libraries="libraryOptions"
    @submit="handleTransferSubmit"
  />

  <GroupVersionDiffDialog
    v-model:open="diffOpen"
    :title="diffTitle"
    :diff="diffResult"
    :loading="diffLoading"
    :error="diffError"
  />


  <RuleSetSelectorDialog
    :open="showRuleSetSelectorDialog"
    :library-id="queryGroupLibraryId"
    :current-rule-set-version-id="selectedNodeForRuleSet?.ruleSetVersionId ?? null"
    @update:open="handleRuleSetSelectorOpenChange"
    @select="handleRuleSetSelected"
    @cancel="handleRuleSetSelectorCancel"
  />
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted, markRaw, provide } from 'vue';
import { useCssToken } from '@/composables/useCssToken';
import { useQueryAssignmentOptions } from '@/composables/useQueryAssignmentOptions';
import { ChevronDown, Copy, Redo2, Trash2, Undo2 } from '@lucide/vue';
import { VueFlow } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { ControlButton, Controls } from '@vue-flow/controls';
import type { Node, Edge, Connection, NodeMouseEvent } from '@vue-flow/core';
import SaveBar from './shared/SaveBar.vue';
import CanvasShell from './shared/CanvasShell.vue';
import InspectorPanel, { type InspectorTab } from './shared/InspectorPanel.vue';
import CodeSnippetPanel, {
  type CodeSnippetArgument,
  type CodeSnippetVariant,
} from './shared/CodeSnippetPanel.vue';
// @ts-ignore - Nuxt auto-import
import { useRuntimeConfig } from '#imports';
import EmptyState from './shared/EmptyState.vue';
import EntityDetailsPanel from './shared/EntityDetailsPanel.vue';
import CanvasObjectEditor from './query-group/CanvasObjectEditor.vue';
import QueryGroupCanvasNode from './query-group/QueryGroupCanvasNode.vue';
import QueryGroupCanvasEdge from './query-group/QueryGroupCanvasEdge.vue';
import VersionToolbar from './shared/VersionToolbar.vue';
import GroupVersionDiffDialog from './query-group/GroupVersionDiffDialog.vue';
import { diffGroupVersions, type GroupVersionDiff } from '../lib/groupVersionDiff';
import RuleSetSelectorDialog from './RuleSetSelectorDialog.vue';
import QueryGroupTransferDialog from './query-group/QueryGroupTransferDialog.vue';
import QueryGroupArgumentsPanel from './query-group/QueryGroupArgumentsPanel.vue';
import { useBrowserDefaults } from '@/composables/useBrowserDefaults';
import SubjectTestsPanel from './tests/SubjectTestsPanel.vue';
import { useTestsSurface } from '../composables/useTestsSurface';
import type { DataGraphOption } from '@/types/data-graphs';
import QueryResultsViewer from './QueryResultsViewer.vue';
import type { SparqlResults } from '@sparql-query-lib/types';
import { toast } from 'vue-sonner';
import { usePanelResize } from '../composables/usePanelResize';
import { buildCanvasNodeData, canvasDirectionOf, handlesFor, useQueryGroupGraphState } from '../composables/useQueryGroupGraphState';
import { authoredNodeLabel, canvasNodeLabel } from '../composables/queryGroupNodeLabel';
import { nodeResultSize, nodeResultView, SHOW_NODE_RESULT } from '../lib/nodeResult';
import { useQueryGroupIO } from '../composables/useQueryGroupIO';
import { useQueryGroupExecution } from '../composables/useQueryGroupExecution';
import { useQueryGroupVersions } from '../composables/useQueryGroupVersions';
import { routeVersionForSelection } from '../lib/entityLifecycle';
import { useQueryGroupState } from '../composables/useQueryGroupState';
import { useCanvasValidation } from '../composables/useCanvasValidation';
import { useQueryGroupLiveValidation } from '../composables/useQueryGroupLiveValidation';
import { useCanvasExecutionStatus } from '../composables/useCanvasExecutionStatus';
import { useAutoLayout } from '../composables/useAutoLayout';
import type { LayoutPoint } from '../composables/useAutoLayout';
import { useScratchRecord } from '../composables/useScratchRecord';
import { useEntityDraft } from '../composables/useEntityDraft';
import { useCallableDrafts } from '../composables/useCallableDrafts';
import { useArgumentSetDrafts } from '../composables/useArgumentSetDrafts';
import { useActiveLibrary } from '../composables/useActiveLibrary';
import { useArgumentSets } from '../composables/useArgumentSets';
import { useBenchmarksStore } from '../composables/useBenchmarksStore';
import { useTestsStore } from '../composables/useTestsStore';
import RunBar from './shared/RunBar.vue';
import type { CreateTarget, RunBarPick } from '../lib/runBar';
import { NO_ARGUMENTS_IRI, emptySettings } from '../lib/benchmarkPlan';
import type { QueryGroupCreationRequest, ValidationIssue } from '../composables/queryGroupTypes';
import {
  createGraphStateFromExpanded,
  type GraphNodeState,
  type GraphEdgeState,
  type QueryGroupGraphState,
} from '../composables/useQueryGroupGraph';
import { variablesForPort, type IoEntityRecord } from '../composables/queryGroupIoModel';
import type { QueryGroupVersionExpandedWithIriMap } from '@sparql-query-lib/contracts';
import { useQueryGroupsStore } from '../composables/useQueryGroupsStore';
import { useApiClient } from '../composables/useApiClient';
import { useCommand } from '../composables/useCommandRegistry';
import { useBackendsStore } from '../composables/useBackendsStore';
import { useQueriesStore } from '../composables/useQueriesStore';
import { useLibrariesStore } from '../composables/useLibrariesStore';
import { DATA_FLOW_TYPES } from '@sparql-query-lib/types';
import { flowTypeLabel, recommendFlowType } from '../composables/edgeFlowTypeDefaults';
import { CANVAS_TEMPLATES, type CanvasTemplate } from '../composables/canvasTemplates';
import { usePageTools, useScreenReport } from '../composables/usePageTools';
import { EDGE_FLOW_TYPES } from '../composables/queryGroupCompatibility';
import { editorTools } from '../lib/webmcp/editorTools';
import { PageToolError, type PageTool } from '../lib/webmcp/pageTools';
import { summarizeResult } from '../lib/webmcp/results';
import { loadLastRun, runCacheKey, saveLastRun } from '@/lib/lastRunCache';
import { CanvasNodeError } from '../composables/queryGroupSaveError';
import { hasOverlaps, pushApartFrom, type CanvasBox } from '../lib/canvasOverlap';
import type { TupleDefinition, TupleEditorUpdatePayload } from '../types/tuple-editor';
import { createSnapshotHistory } from '../lib/canvasHistory';
import { useRecordPane } from '@/composables/useRecordPane';

/** Tells the workspace when the open record has loaded, so it can lift its placeholder. */
const recordPane = useRecordPane();

const graphPattern = useCssToken('--graph-pattern', '#e9ecef');

const props = defineProps<{
  creationRequest: QueryGroupCreationRequest | null;
  queryGroupId?: string | null;
  /** The browser-local record when this is an unsaved group (nav doc §1). */
  scratchId?: string | null;
  versionNumber?: number | null;
}>();

const emit = defineEmits<{
  'creation-consumed': [];
  'update:versionNumber': [version: number | null];
  'query-group-deleted': [groupId: string];
  'query-group-cloned': [groupId: string, libraryId: string];
  'query-group-moved': [groupId: string, libraryId: string];
  /** A scratch group became a real one; the shell reselects it as saved. */
  'scratch-saved': [payload: { id: string; name: string; libraryId: string }];
  /**
   * An argument set was saved from this screen. Separate from `scratch-saved`,
   * which is about the group: the Argument sets rail lists saved sets from the
   * server and has no other way to hear that one has arrived.
   */
  'argument-set-saved': [payload: { id: string }];
  /** A test or a benchmark was created from the run sentence; open it. */
  'open-entity': [payload: { type: 'test' | 'benchmark' | 'queryGroup'; id: string }];
}>();

const lastCreationToken = ref<number>(0);
const queryGroupsStore = useQueryGroupsStore();
const benchmarksStore = useBenchmarksStore();
const apiClient = useApiClient();
const backendsStore = useBackendsStore();
const queriesStore = useQueriesStore();
const librariesStore = useLibrariesStore();

/*
 * Both elements belong to the shell now — the split `usePanelResize` measures
 * the drag against, and the surface an overlay is positioned in. Read through
 * the shell rather than mirrored into refs of our own: a mirror is written by
 * a watcher, and a watcher has a flush order to be wrong about.
 */
const canvasShellRef = ref<InstanceType<typeof CanvasShell> | null>(null);
const workAreaRef = computed<HTMLElement | null>(() => canvasShellRef.value?.rootEl ?? null);
const canvasContainerRef = computed<HTMLElement | null>(() => canvasShellRef.value?.surfaceEl ?? null);
/** The VueFlow instance, for fitting the view after a layout run. */
const vueFlowRef = ref<{
  fitView: (options?: Record<string, unknown>) => void;
  updateNodeInternals: (ids?: string[]) => void;
  getViewport?: () => { x: number; y: number; zoom: number };
  setCenter?: (x: number, y: number, options?: Record<string, unknown>) => void;
  setViewport?: (viewport: { x: number; y: number; zoom: number }) => void;
  dimensions?: { width: number; height: number };
} | null>(null);
const {
  panelWidthPercent: leftPanelWidth,
  startResize: startVerticalResize,
  resetWidth: resetPanelWidth,
} = usePanelResize({
  containerRef: workAreaRef,
  storageKey: 'queryGroup',
});
// Details first, as on the query screen: what this group is comes before what
// you can pass it and what came back.
const activeResultsTab = ref<string>('details');
const nodeTypes = {
  'query-group-node': markRaw(QueryGroupCanvasNode),
};
const edgeTypes = {
  'query-group-edge': markRaw(QueryGroupCanvasEdge),
};

const collectQueryVersionIdsFromGraph = () => {
  const ids = new Set<string>();
  for (const node of graph.currentGraphState.value.nodes) {
    if (node.kind !== 'query' && node.kind !== 'dynamic') {
      continue;
    }
    const versionId = node.queryVersionId ?? node.queryId;
    if (typeof versionId === 'string' && versionId.trim().length > 0) {
      ids.add(versionId);
    }
  }
  return Array.from(ids);
};

const syncQueryNamesToGraph = () => {
  const versionIds = collectQueryVersionIdsFromGraph();
  if (!versionIds.length) {
    return;
  }
  const nameMap = queriesStore.getQueryNamesByVersionIds(versionIds);
  graph.mergeIriMap(nameMap);
};

const mintTempId = (kind: string) => {
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  return `urn:ui-temp:${kind}-${Date.now().toString(36)}-${randomSuffix}`;
};

const sampleExpanded: QueryGroupVersionExpandedWithIriMap = {
  queryGroupVersion: {
    id: 'urn:sqlib:group-version:new',
    version: 1,
    startNode: 'urn:sqlib:startnode:start-1',
    endNode: 'urn:sqlib:endnode:end-1',
    executionNodes: [],
    edges: [],
    canvasData: null,
    comment: null,
    dateCreated: null,
    dateModified: null,
    isPartOf: 'urn:sqlib:group:new',
  },
  executionNodes: [],
  startNode: {
    id: 'urn:sqlib:startnode:start-1',
    outputs: [],
    dateCreated: null,
    dateModified: null,
  },
  endNode: {
    id: 'urn:sqlib:endnode:end-1',
    inputs: [],
    mediaType: null,
    dateCreated: null,
    dateModified: null,
  },
  edges: [],
  queryNodes: [],
  dynamicQueryNodes: [],
  ruleSetNodes: [],
  patchNodes: [],
  startNodes: [],
  endNodes: [],
  tupleMembers: [],
  inputTuples: [],
  outputTuples: [],
  inputs: [],
  outputs: [],
  rdfOutputs: [],
  booleanOutputs: [],
  queryIdInputs: [],
  queryVersions: [],
  iriMap: {
    'urn:__START__': 'urn:sqlib:startnode:start-1',
    'urn:__END__': 'urn:sqlib:endnode:end-1',
  },
};

const initialGraphState = createGraphStateFromExpanded(sampleExpanded);

const graph = useQueryGroupGraphState({
  initialGraphState,
});

const io = useQueryGroupIO({
  graph,
  toast,
});

const versions = useQueryGroupVersions({
  graph,
  io,
  queryGroupsStore,
  queriesStore,
  apiClient,
  toast,
});

let resetExecutionStateImpl: () => void = () => {};

const state = useQueryGroupState({
  graph,
  versions,
  io,
  queryGroupsStore,
  apiClient,
  toast,
  onCreationConsumed: () => emit('creation-consumed'),
  resetExecutionState: () => resetExecutionStateImpl(),
  onGroupDeleted: (groupId) => emit('query-group-deleted', groupId),
  onGroupCloned: (groupId, libraryId) => emit('query-group-cloned', groupId, libraryId),
  onGroupMoved: (groupId, libraryId) => emit('query-group-moved', groupId, libraryId),
});

const {
  queryGroupState,
  queryGroupId,
  queryGroupName,
  queryGroupDescription,
  queryGroupLibraryId,
  queryGroupStamps,
  versionComment,
  isSaving,
  isLoading,
  isGraphLoading,
  graphLoadError,
  beginCreate,
  loadFromRoute,
  submitMetadata,
  saveQueryGroup,
  saveNewVersion,
  deleteQueryGroup,
  cloneQueryGroup,
  moveQueryGroup,
} = state;

const { activeLibraryId, activeLibraryName } = useActiveLibrary();

/*
 * The library this group belongs to, or will belong to once saved. A scratch
 * group has no `isPartOf` yet but is saved into the active library, so its
 * nodes take that library's default backend - otherwise a new node starts with
 * no backend at all and the first save is refused for it.
 */
const owningLibraryId = computed(() => queryGroupLibraryId.value || activeLibraryId.value || '');

/**
 * Argument sets for this group, over the same composable the query screen uses.
 *
 * It lives here rather than inside the panel so Execute and the Arguments tab
 * agree on what runs — the same arrangement `QueryWorkArea` has with
 * `QueryResultsPanel`. Scratch sets, drafts and saved versions all come
 * with it; the group screen no longer keeps its own list-and-select state.
 */
// The library is passed so the switcher can offer sets made elsewhere in it,
// with their fit against this group. See `useArgumentSets.loadArgumentSets`.
const argumentSetsState = useArgumentSets(
  queryGroupId,
  'queryGroup',
  () => queryGroupLibraryId.value || activeLibraryId.value,
  {
    onSaved: (id) => emit('argument-set-saved', { id }),
    // A scratch group has no server id either; see QueryWorkArea.
    scratchTargetId: () => props.scratchId ?? null,
  },
);

const config = useRuntimeConfig();

const execution = useQueryGroupExecution({
  graph,
  io,
  queryGroupId,
  queryGroupLibraryId: owningLibraryId,
  selectedVersionId: versions.selectedVersionId,
  selectedVersionNumber: versions.selectedVersionNumber,
  activeResultsTab,
  backendsStore,
  queriesStore,
  librariesStore,
  queryGroupsStore,
  apiClient,
  toast,
  getSelectedArgumentSetId: () => argumentSetsState.executionArgumentSetId.value,
  getInlineArguments: () => argumentSetsState.inlineExecutionPayload(),
  getDataGraphInputs: () => runDataGraphInputs.value,
});

resetExecutionStateImpl = () => {
  execution.validationIssues.value = [];
  execution.executionError.value = null;
  execution.executionResultRaw.value = null;
  execution.executionResultJson.value = null;
  execution.executionContentType.value = null;
  execution.isExecuting.value = false;
  execution.selectedBackendId.value = null;
};

const nodes = graph.nodes;
const edges = graph.edges;
const currentGraphState = graph.currentGraphState;
const selectedCanvasDetail = graph.selectedCanvasDetail;

/**
 * The group's data graph inputs — the RDF slots its start node declares.
 *
 * A run fills these from the library the same way it fills the tuple slots from
 * an argument set, and the two are independent: a group may declare both, so
 * choosing a graph here never displaces the argument set chosen above.
 */
const startDataGraphInputPorts = computed(() => {
  const startNode = currentGraphState.value.nodes.find((node) => node.kind === 'start');
  if (!startNode) return [];
  return startNode.outputs
    .filter((port) => port.entityType === 'TriplesQuadsIO')
    .map((port) => ({
      id: port.id,
      label: currentGraphState.value.ioEntities[port.id]?.name ?? port.label ?? port.id,
    }));
});

/** Saved graphs offered for those slots, newest version of each. */
const dataGraphOptions = ref<DataGraphOption[]>([]);

/**
 * The `DataGraphVersion` picked for each start-node data graph input, by slot.
 *
 * Its own state, beside the argument set rather than inside it: an argument
 * set carries no graphs (`docs/proposals/argument-sets-without-graphs.md`).
 * Which port each fills is the group's, and it routes by position: entry N
 * fills the Nth declared input.
 */
const groupDataGraphs = ref<Array<string | null>>([]);

/*
 * Each group opens with its browser defaults: its argument set, and its data
 * graphs resolved to the version each would select now. Nothing here is kept
 * per browser, so the order is the URL's set (none on this screen), then the
 * default, then nothing. Registered after the argument sets, so their watcher
 * has cleared the previous group's selection first.
 */
const browserDefaults = useBrowserDefaults();
/** True while this browser's default argument set for the group is being applied. */
const argumentDefaultPending = ref(false);
watch(queryGroupId, async (id, previous) => {
  // Another group's picks go; a scratch group's picks stay when its first
  // save gives it an id, because they are this group's.
  if (previous) groupDataGraphs.value = [];
  if (!id) return;
  argumentDefaultPending.value = true;
  void browserDefaults.applyArgumentSet('queryGroup', id, argumentSetsState)
    .catch(() => false)
    .finally(() => { if (queryGroupId.value === id) argumentDefaultPending.value = false; });
  const { dataGraphs } = await browserDefaults.load('queryGroup', id);
  const resolved = await browserDefaults.resolveDataGraphs(dataGraphs);
  // Only if this is still the group open and nothing was picked meanwhile.
  if (queryGroupId.value === id && groupDataGraphs.value.length === 0) {
    groupDataGraphs.value = resolved;
  }
}, { immediate: true });

/** The run's `dataGraphs`, in slot order, with the inputs left open dropped. */
const runDataGraphInputs = computed(() => groupDataGraphs.value
  .filter((versionId): versionId is string => !!versionId)
  .map((dataGraphVersionId) => ({ dataGraphVersionId })));

/**
 * Load the saved graphs this group could run against.
 *
 * Scoped to the group's library and to each graph's current version, the same
 * rule the rules editor's picker follows: pinning an older version is a saved
 * Test's job, not a run bar's. A failure costs the picker its contents and
 * nothing else — a group with no data graph slot never reads this.
 */
async function loadDataGraphOptions() {
  const libraryId = queryGroupLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    dataGraphOptions.value = [];
    return;
  }
  try {
    const graphs = await apiClient.listDataGraphs({ library: libraryId });
    const inLibrary = graphs.filter(
      (graph) => (graph.isPartOf ?? []).includes(libraryId) && graph.currentVersion,
    );
    const options = await Promise.all(
      inLibrary.map(async (graph) => {
        const versions = await apiClient.listDataGraphVersions(graph.id);
        const current = versions.find((version) => version.id === graph.currentVersion) ?? versions.at(-1);
        if (!current) return null;
        const triples = current.tripleCount ?? 0;
        return {
          versionId: current.id,
          name: graph.name,
          version: current.version,
          detail: `${triples} ${triples === 1 ? 'triple' : 'triples'}, ${current.contentFormat}`,
          graphId: graph.id,
        } satisfies DataGraphOption;
      }),
    );
    dataGraphOptions.value = options.filter((option): option is DataGraphOption => option !== null);
  } catch (error) {
    console.warn('[QueryGroupWorkArea] Failed to load data graphs:', error);
    dataGraphOptions.value = [];
  }
}

// Loaded when the group turns out to declare a data graph slot, and not
// before: a group with none never asks the library for graphs it cannot use.
watch(
  () => startDataGraphInputPorts.value.length > 0,
  (declaresGraphInput) => {
    if (declaresGraphInput && dataGraphOptions.value.length === 0) void loadDataGraphOptions();
  },
);



const ioDraftStore = io.ioDraftStore;
const inputTuples = io.inputTuples;

const {
  addTuple: addTupleInternal,
  removeTuple: removeTupleInternal,
  addVariable: addVariableInternal,
  removeVariable: removeVariableInternal,
  updateVariable: updateVariableInternal,
  saveStartInputs: saveStartInputsInternal,
} = io.tupleEditor;

const addTuple = () => addTupleInternal();
const removeTuple = (tupleIndex: number) => removeTupleInternal(tupleIndex);
const addVariable = (tupleIndex: number) => addVariableInternal(tupleIndex);
const removeVariable = (tupleIndex: number, variableIndex: number) =>
  removeVariableInternal(tupleIndex, variableIndex);
const updateTupleVariable = (payload: TupleEditorUpdatePayload) =>
  updateVariableInternal(payload);
const saveStartInputs = () => saveStartInputsInternal();

/**
 * The selected node's input tuples that no edge feeds. Each one runs
 * unconstrained, which is seldom what the author meant.
 */
const unboundInputTuples = computed(() => {
  const detail = selectedCanvasDetail.value;
  if (detail?.type !== 'node' || detail.node.kind === 'start' || detail.node.kind === 'end') return [];
  const state = graph.currentGraphState.value;
  const fed = new Set(state.edges
    .filter((edge) => edge.target === detail.node.id && edge.targetInputId)
    .map((edge) => edge.targetInputId));
  const model = { entities: state.ioEntities, members: state.tupleMembers, variables: state.variables };
  return detail.node.inputs
    .filter((port) => port.entityType === 'QueryInputTuple' && !fed.has(port.id))
    .map((port) => ({
      portId: port.id,
      variables: (variablesForPort(port.id, model) ?? []).map((variable) => variable.variableName),
    }))
    .filter((input) => input.variables.length > 0);
});

/**
 * Make a node's unfed input a group input: a start tuple with the same
 * variables, and a bindings edge from it to the node. The author can then give
 * values in the Arguments tab, and a caller has to.
 */
function exposeAsGroupInput({ nodeId, portId }: { nodeId: string; portId: string }) {
  const input = unboundInputTuples.value.find((entry) => entry.portId === portId);
  const start = graph.currentGraphState.value.nodes.find((node) => node.kind === 'start');
  if (!input || !start) {
    toast.error('This input cannot be exposed: the group has no start node');
    return;
  }
  addTupleInternal();
  const tupleIndex = inputTuples.value.length - 1;
  input.variables.forEach((name, variableIndex) => {
    addVariableInternal(tupleIndex);
    updateVariableInternal({ tupleIndex, variableIndex, field: 'name', value: name.replace(/^\?/, '') });
  });
  try {
    io.normalizeStartTuples();
  } catch (error) {
    removeTupleInternal(tupleIndex);
    toast.error(error instanceof Error ? error.message : 'Could not add the group input');
    return;
  }
  const tupleId = inputTuples.value[tupleIndex]?.id;
  const edgeId = `urn:ui-temp:edge-${edgeIdCounter++}`;
  const { applied, diagnostics } = graph.connectNodes({
    edgeId,
    sourceId: start.id,
    targetId: nodeId,
    flowType: 'VARIABLE_BINDINGS',
  });
  if (!applied || !tupleId) {
    toast.error(diagnostics.find((entry) => entry.level === 'error')?.message ?? 'Could not connect the group input');
    return;
  }
  graph.updateEdgeSourceOutput(edgeId, tupleId);
  graph.updateEdgeTargetInput(edgeId, portId);
  const names = input.variables.map((name) => `?${name.replace(/^\?/, '')}`).join(' ');
  toast.success(`${names} is now a group input. Give it values in the Arguments tab.`);
}
const registerRdfIoEntity = io.registerRdfIoEntity;
const registerQueryIdInput = io.registerQueryIdInput;
const unregisterIoEntity = io.unregisterIoEntity;
const unregisterQueryIdInput = io.unregisterQueryIdInput;

const selectedBackendId = execution.selectedBackendId;
const availableBackends = execution.availableBackends;
const requiresBackend = execution.requiresBackend;
const availableBackendObjects = execution.availableBackendObjects;
const validationIssues = execution.validationIssues;

/*
 * Two halves of the same picture, shown as one.
 *
 * `liveIssues` is what the canvas can decide for itself and so follows every
 * edit; `validationIssues` is what only the server can answer - whether the
 * things this graph references still exist - and so describes the version as
 * it was at the last run or save. Merging them is what lets the canvas say
 * something while a group is being built instead of only after it is run.
 */
const { liveIssues } = useQueryGroupLiveValidation({ graphState: currentGraphState });

const allValidationIssues = computed<ValidationIssue[]>(() => {
  /*
   * One entry per problem, at the worse of the two severities.
   *
   * The live pass reuses `/validate`'s codes precisely so the same problem
   * found by both halves collapses to one line rather than reading as two. The
   * severities can legitimately differ - a reference the live pass calls
   * incomplete is one the server, asked about a version someone is about to
   * run, calls blocking - and in that disagreement the blocking answer is the
   * one the author needs to see.
   */
  const byKey = new Map<string, ValidationIssue>();
  const keyOf = (issue: ValidationIssue) => `${issue.entityId ?? ''}|${issue.code ?? issue.message}`;

  for (const issue of [...liveIssues.value, ...validationIssues.value]) {
    const key = keyOf(issue);
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, issue);
    else if (existing.level !== 'error' && issue.level === 'error') byKey.set(key, issue);
  }
  return [...byKey.values()];
});

// Paint validation issues onto the canvas rather than leaving them in a flat list.
const canvasValidation = useCanvasValidation({
  validationIssues: allValidationIssues,
  nodes,
  edges,
  graphState: currentGraphState,
});
const graphLevelIssues = canvasValidation.graphLevelIssues;

/** Jump from a listed issue to the thing it is about. */
const focusValidationIssue = (issue: ValidationIssue) => {
  const target = canvasValidation.resolveTarget(issue);
  if (!target) return;
  activeResultsTab.value = 'editor';
  if (target.type === 'node') {
    graph.selectNode(target.id);
  } else if (target.type === 'edge') {
    graph.selectEdge(target.id);
  } else {
    if (target.parentNodeId) graph.selectNode(target.parentNodeId);
    graph.selectIoEntity(target.id, target.parentNodeId ?? null);
  }
};

const nodeExecutions = execution.nodeExecutions;
const failedNodeId = execution.failedNodeId;
const isExecuting = execution.isExecuting;

/* ------------------------------------------------------------------ *
 * The run sentence (design 3b)
 * ------------------------------------------------------------------ */

const argumentsSummary = computed(() => {
  const selection = argumentSetsState.selection.value;
  if (selection.kind === 'none') return '';
  const label = argumentSetsState.stateLabel.value;
  const name = argumentSetsState.name.value || 'unnamed set';
  return label ? `${name} ${label}` : name;
});

/**
 * The group's inputs, as `?name`s. With no arguments each one runs
 * unconstrained, so the run bar says which: a group that returns every
 * language when the author meant one should not look like a bug.
 */
const openInputNames = computed(() => [...new Set(inputTuples.value
  .flatMap((tuple) => tuple.variables.map((variable) => variable.name))
  .filter((name): name is string => !!name)
  .map((name) => `?${name.replace(/^\?/, '')}`))]);

const openInputsLabel = computed(() => {
  const names = openInputNames.value;
  if (names.length === 0) return undefined;
  const shown = names.length > 3 ? `${names.slice(0, 3).join(' ')} +${names.length - 3}` : names.join(' ');
  return `${shown} left open`;
});

const runInputs = computed<RunBarPick[]>(() => [{
  key: 'arguments',
  kind: 'arguments',
  value: argumentsSummary.value,
  empty: !argumentsSummary.value,
  pending: !argumentsSummary.value && argumentDefaultPending.value,
  emptyLabel: openInputsLabel.value,
  icon: 'arguments',
  title: argumentsSummary.value
    ? `Arguments: ${argumentsSummary.value} — open the Arguments tab to change them`
    : openInputNames.value.length > 0
      ? `No arguments: ${openInputNames.value.join(', ')} match anything. Open the Arguments tab to give values.`
      : 'No arguments — open the Arguments tab to choose a set or type values',
}]);

function showArgumentsTab() {
  activeResultsTab.value = 'arguments';
}

/* ------------------------------------------------------------------ *
 * What the recipe can be kept as
 * ------------------------------------------------------------------ */

const creatingFromRecipe = ref<CreateTarget | null>(null);

/*
 * A group test names an argument set and nothing else — no backend, no data
 * graph — because the group's nodes carry the stores (`subjectKinds.ts`). So
 * the only thing either object needs from this screen is a saved group and,
 * for a benchmark, a version to point its subject spec at.
 */
const createDisabledReason = computed<Partial<Record<CreateTarget, string | null>>>(() => {
  const unsaved = isNewQueryGroup.value || !queryGroupId.value
    ? 'Save this group first — a test and a benchmark both name a saved group.'
    : null;
  return {
    test: unsaved,
    benchmark: unsaved
      ?? (!versions.selectedVersionId.value ? 'Save a version first — a benchmark names one.' : null),
  };
});

async function createFromRecipe(target: CreateTarget) {
  if (createDisabledReason.value[target] || creatingFromRecipe.value) return;
  creatingFromRecipe.value = target;
  try {
    if (target === 'test') await createTestFromRecipe();
    else await createBenchmarkFromRecipe();
  } catch (error: unknown) {
    console.error(`[QueryGroupWorkArea] Failed to create a ${target}:`, error);
    toast.error(error instanceof Error ? error.message : `Failed to create a ${target}`);
  } finally {
    creatingFromRecipe.value = null;
  }
}

async function createTestFromRecipe() {
  const libraryId = queryGroupLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    toast.error('Choose a library first.');
    return;
  }
  // No `tags`, deliberately: with no form to ask on, the new test takes the
  // server's default — the query group's own tags, copied.
  const { data: created } = await apiClient.createTest({
    name: `${queryGroupName.value.trim() || 'Query group'} — recipe`,
    subject: queryGroupId.value,
    subjectKind: 'queryGroup',
    isPartOf: [libraryId],
  });
  await apiClient.createTestVersion(created.id, {
    expectationKind: 'smoke',
    subjectVersion: versions.selectedVersionId.value,
    backend: null,
    cases: [{
      name: null,
      expected: null,
      expectedFormat: null,
      ordered: null,
      argumentSetVersion: argumentSetsState.executionArgumentSetId.value,
      dataGraphVersion: null,
      dataGraphs: runDataGraphInputs.value.map(({ dataGraphVersionId }) => ({ dataGraphVersion: dataGraphVersionId })),
      tupleSeeds: null,
    }],
  });
  // One click made a saved test, so the same toast can take it back.
  const groupId = queryGroupId.value;
  toast.success('Created a test from this recipe — add an expectation when you know what it should return', {
    duration: 10000,
    action: {
      label: 'Undo',
      onClick: () => void undoCreatedTest(created.id, groupId),
    },
  });
  emit('open-entity', { type: 'test', id: created.id });
}

async function undoCreatedTest(testId: string, groupId: string | null) {
  try {
    await useTestsStore().deleteTest(testId);
    toast.success('Test removed');
    if (groupId) emit('open-entity', { type: 'queryGroup', id: groupId });
  } catch (error) {
    console.error('[QueryGroupWorkArea] Failed to remove the new test', error);
    toast.error('Could not remove the test. Delete it from the Tests section.');
  }
}

/**
 * The argument reference a promoted benchmark should name — the set, not the
 * version. See the twin in `QueryWorkArea.vue` (issue #246).
 */
function promotedArgumentSetId(): string | null {
  if (!argumentSetsState.executionArgumentSetId.value) return null;
  return argumentSetsState.selectedSetId.value;
}

async function createBenchmarkFromRecipe() {
  const experiment = await benchmarksStore.createExperiment({
    name: `${queryGroupName.value.trim() || 'Query group'} — recipe`,
    description: null,
    status: 'Active',
    // The experiment lives with the group it measures.
    isPartOf: (queryGroupLibraryId.value || activeLibraryId.value)!,
  });
  await benchmarksStore.createVersion(experiment.id, {
    subjectSpecs: [{
      subject: versions.selectedVersionId.value!,
      inputs: [promotedArgumentSetId() ?? NO_ARGUMENTS_IRI],
    }],
    ...emptySettings(),
  });
  toast.success('Created a benchmark from this recipe — press Run on it to collect timings');
  emit('open-entity', { type: 'benchmark', id: experiment.id });
}

// Per-node execution feedback on the canvas (status ring, duration, row counts).
const canvasExecution = useCanvasExecutionStatus({
  nodeExecutions,
  failedNodeId,
  isExecuting,
  nodes,
});
const totalNodeDurationMs = canvasExecution.totalDurationMs;


const selectedResultFormat = execution.selectedResultFormat;

/* ------------------------------------------------------------------ *
 * Per-node results
 *
 * A run with node detail brings back each node's own result as well as the
 * group's. The Results tab shows one at a time; the group's is the default.
 * ------------------------------------------------------------------ */

const GROUP_RESULT = '';
const resultSourceId = ref<string>(GROUP_RESULT);

const nodeResultOptions = computed(() => {
  const labels = new Map(graph.currentGraphState.value.nodes.map((node) => [
    node.id,
    canvasNodeLabel(node, graph.currentGraphState.value.iriMap),
  ]));
  return nodeExecutions.value
    .filter((detail) => nodeResultView(detail) !== null && labels.has(detail.nodeId))
    .map((detail) => {
      const size = nodeResultSize(detail);
      return { id: detail.nodeId, label: `${labels.get(detail.nodeId)}${size ? ` (${size})` : ''}` };
    });
});

const shownResult = computed(() => {
  const id = resultSourceId.value;
  const view = id ? nodeResultView(nodeExecutions.value.find((detail) => detail.nodeId === id)) : null;
  if (view) return view;
  return {
    raw: executionResultRaw.value,
    json: executionResultJson.value,
    contentType: executionContentType.value,
  };
});
const shownResultJson = computed(() => shownResult.value.json as SparqlResults | null);

// A new run starts on the group's result.
watch(nodeExecutions, () => {
  if (!nodeResultOptions.value.some((option) => option.id === resultSourceId.value)) {
    resultSourceId.value = GROUP_RESULT;
  }
});

// Clicking a node that has a result, with the Results tab open, shows it.
watch(() => {
  const detail = selectedCanvasDetail.value;
  return detail?.type === 'node' ? detail.node.id : null;
}, (nodeId) => {
  if (activeResultsTab.value !== 'results' || !nodeId) return;
  if (nodeResultOptions.value.some((option) => option.id === nodeId)) resultSourceId.value = nodeId;
});

/** Open the Results tab on one node's result. */
function showNodeResult(nodeId: string) {
  activeResultsTab.value = 'results';
  if (nodeResultOptions.value.some((option) => option.id === nodeId)) {
    resultSourceId.value = nodeId;
    return;
  }
  // The server caps what it sends back per node; the count is still right.
  toast.info('This node ran, but its result was too large to send back. Run its query on its own to see it.');
}
provide(SHOW_NODE_RESULT, showNodeResult);
const executionError = execution.executionError;
const executionResultRaw = execution.executionResultRaw;
const executionResultJson = execution.executionResultJson;
const executionContentType = execution.executionContentType;

const showRuleSetSelectorDialog = ref(false);
const selectedNodeForRuleSet = ref<GraphNodeState | null>(null);

const versionOptions = versions.versionOptions;
const selectedVersion = versions.selectedVersionId;
const selectedVersionNumber = versions.selectedVersionNumber;
const selectedVersionId = versions.selectedVersionId;
const currentVersionNumberForDisplay = versions.currentVersionNumberForDisplay;
const versionMetadata = versions.versionMetadata;

/* ------------------------------------------------------------------ *
 * Compare a version with the current one
 * ------------------------------------------------------------------ */

const diffOpen = ref(false);
const diffLoading = ref(false);
const diffError = ref<string | null>(null);
const diffResult = ref<GroupVersionDiff | null>(null);
const diffTitle = ref('');

/** A version as graph state, with its queries named the way the canvas names them. */
async function graphStateOfVersion(groupId: string, versionNumber: number): Promise<QueryGroupGraphState> {
  const expanded = await queryGroupsStore.fetchQueryGroupVersion(groupId, versionNumber);
  const state = createGraphStateFromExpanded(expanded);
  const versionIds = state.nodes
    .map((node) => node.queryVersionId ?? node.queryId ?? null)
    .filter((id): id is string => !!id);
  if (versionIds.length > 0 && queriesStore.queries.value.length === 0) await queriesStore.loadQueries();
  const names: Record<string, string> = { ...queriesStore.getQueryNamesByVersionIds(versionIds) };
  for (const entry of expanded.queryVersions ?? []) {
    const name = entry?.isPartOf ? queriesStore.queries.value.find((query) => query.id === entry.isPartOf)?.name : null;
    if (entry?.id && name) names[entry.id] = name;
  }
  return { ...state, iriMap: { ...state.iriMap, ...names } };
}

async function compareVersion(versionId: string) {
  const groupId = queryGroupId.value;
  const currentId = versions.currentVersionId.value;
  const before = versionMetadata.value[versionId]?.versionNumber ?? null;
  const after = currentId ? versionMetadata.value[currentId]?.versionNumber ?? null : null;
  if (!groupId || before === null || after === null) return;
  diffTitle.value = `What changed from v${before} to v${after}`;
  diffResult.value = null;
  diffError.value = null;
  diffLoading.value = true;
  diffOpen.value = true;
  try {
    const [was, now] = await Promise.all([graphStateOfVersion(groupId, before), graphStateOfVersion(groupId, after)]);
    diffResult.value = diffGroupVersions(was, now, (id) => (id ? now.iriMap[id] ?? was.iriMap[id] ?? id : 'nothing'));
  } catch (error) {
    diffError.value = error instanceof Error ? error.message : 'Could not load the versions';
  } finally {
    diffLoading.value = false;
  }
}

const queryGroupIdShort = computed(() =>
  queryGroupId.value ? queryGroupId.value.slice(-6) : '',
);
const isNewQueryGroup = computed(() => queryGroupState.value === 'new');

const edgeFlowTypeOptions = ['CONTROL_FLOW', ...DATA_FLOW_TYPES];

const selectedNodeQueryId = computed(() => {
  const detail = selectedCanvasDetail.value;
  if (!detail || detail.type !== 'node') return null;
  if (detail.node.kind !== 'query' && detail.node.kind !== 'dynamic') return null;
  return detail.node.queryId ?? null;
});

const queryDefaultBackend = computed(() => {
  const queryId = selectedNodeQueryId.value;
  if (!queryId) return null;
  const query = queriesStore.queries.value.find(q => q.id === queryId);
  return query?.defaultBackend ?? null;
});

const libraryDefaultBackend = computed(() => {
  const libraryId = owningLibraryId.value;
  if (!libraryId) return null;
  const library = librariesStore.libraries.value.find(lib => lib.id === libraryId);
  return library?.defaultBackend ?? null;
});

// The inspector reads members and variables from the normalized graph state
// rather than from the save-payload drafts. The drafts are keyed the same way,
// but they are filled by whichever code path last ran - which is exactly the
// assignment-versus-reload asymmetry this panel kept exposing.

const selectedValidationIssues = computed<ValidationIssue[]>(() => {
  const detail = selectedCanvasDetail.value;
  if (!detail) {
    return [];
  }
  if (detail.type === 'node') {
    return allValidationIssues.value.filter(issue => issue.entityId === detail.node.id);
  }
  if (detail.type === 'edge') {
    return allValidationIssues.value.filter(issue => issue.entityId === detail.edge.id);
  }
  if (detail.type === 'io') {
    return allValidationIssues.value.filter(issue => issue.entityId === detail.entity.id);
  }
  return [];
});

const issueCounts = computed(() => ({
  errors: allValidationIssues.value.filter((issue) => issue.level === 'error').length,
  warnings: allValidationIssues.value.filter((issue) => issue.level === 'warning').length,
}));

const issueCountText = computed(() => {
  const { errors, warnings } = issueCounts.value;
  const parts = [];
  if (errors > 0) parts.push(`${errors} ${errors === 1 ? 'problem' : 'problems'}`);
  if (warnings > 0) parts.push(`${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`);
  return parts.join(', ');
});

const issueCountTitle = computed(() => (issueCounts.value.errors > 0
  ? 'This group cannot run until these are fixed. Click to go to the first one.'
  : 'This group can run, but check these first. Click to go to the first one.'));

function focusFirstIssue() {
  const first = allValidationIssues.value.find((issue) => issue.level === 'error') ?? allValidationIssues.value[0];
  if (first) focusValidationIssue(first);
}

const blockingIssues = computed(() =>
  allValidationIssues.value.filter(issue => issue.level === 'error'),
);

const handleSelectedVersionChange = (value: string | null) => {
  // Opening another version replaces the canvas. The edits stay in the draft.
  if (value !== versions.selectedVersionId.value) groupDraft.flushDraft();
  versions.setSelectedVersion(value);
};


const copyQueryGroupId = async () => {
  if (!queryGroupId.value) {
    toast.error('No query group selected');
    return;
  }
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      throw new Error('Clipboard API unavailable');
    }
    await navigator.clipboard.writeText(queryGroupId.value);
    toast.success('Query Group ID Copied');
  } catch (error) {
    console.error('Failed to copy query group ID:', error);
    toast.error('Failed to copy Query Group ID');
  }
};

const copyQueryGroupVersionId = async () => {
  const versionId = selectedVersionId.value;
  if (!versionId) {
    toast.error('No version ID available');
    return;
  }
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      throw new Error('Clipboard API unavailable');
    }
    await navigator.clipboard.writeText(versionId);
    toast.success('Query Group Version ID Copied');
  } catch (error) {
    console.error('Failed to copy query group version ID:', error);
    toast.error('Failed to copy Query Group Version ID');
  }
};

/* ------------------------------------------------------------------ *
 * Scratch groups.
 *
 * `+ New` in the Groups sidebar used to open a dialog that asked for a name
 * and a library before it would give you a canvas — the one section that still
 * made you fill in a form before you could start. A group's body is a canvas
 * rather than a string, which is why it was left behind, but a canvas
 * serializes: `QueryGroupGraphState` is plain data, so the browser-local
 * record holds the graph the same way a query's record holds its SPARQL, and
 * Save creates the group and its v1 in one click (nav doc §1).
 * ------------------------------------------------------------------ */

const draftsStore = useCallableDrafts();
const argumentSetDrafts = useArgumentSetDrafts();
const isSavingVersion = ref(false);

interface GroupScratchBody {
  graphState?: QueryGroupGraphState;
  /** Node positions, kept beside the graph because the graph does not hold them. */
  canvasData?: string | null;
}

const { isScratch, flush: flushScratch } = useScratchRecord({
  scratchId: () => props.scratchId,
  missingMessage: 'That scratch group is not in this browser',
  track: [() => graph.currentGraphState.value, queryGroupName, queryGroupDescription],
  hydrate: (record) => {
    const body = (record.body ?? {}) as GroupScratchBody;
    queryGroupState.value = 'new';
    queryGroupId.value = '';
    queryGroupName.value = record.name;
    queryGroupDescription.value = record.description ?? '';
    queryGroupLibraryId.value = '';
    versions.reset();
    versions.currentVersionNumberForDisplay.value = null;
    versions.selectedVersionId.value = null;
    versions.selectedVersionNumber.value = null;
    const graphState = body.graphState ?? graph.initialGraphState;
    graph.applyGraphState({
      ...graphState,
      version: { ...graphState.version, canvasData: body.canvasData ?? null },
    });
    io.resetDrafts();
  },
  collect: (record) => ({
    name: queryGroupName.value || record.name,
    description: queryGroupDescription.value || null,
    body: {
      graphState: graph.currentGraphState.value,
      canvasData: graph.serializeCanvasSnapshot(),
    } satisfies GroupScratchBody,
  }),
});

/**
 * The last run, kept in the browser between visits — the same bargain the
 * scratch store makes for unsaved bodies. A group's result is three refs
 * rather than one payload, so they travel together; see `lib/lastRunCache.ts`
 * for what it will and will not keep.
 */
interface CachedGroupRun {
  raw: string | null;
  json: unknown;
  contentType: string | null;
}

const lastRunKey = computed(() => (isScratch.value
  ? runCacheKey('query-group-scratch', props.scratchId)
  : runCacheKey('query-group', queryGroupId.value)));

/** What the cache holds for the open record, so a restore is not re-saved. */
let heldRun: string | null = null;

watch(
  lastRunKey,
  (key, previous) => {
    if (key === previous) return;
    const restored = loadLastRun<CachedGroupRun>(key);
    heldRun = restored ? JSON.stringify(restored) : null;
    executionResultRaw.value = restored?.raw ?? null;
    executionResultJson.value = (restored?.json ?? null) as typeof executionResultJson.value;
    executionContentType.value = restored?.contentType ?? null;
  },
  { immediate: true },
);

watch([executionResultRaw, executionResultJson, executionContentType], ([raw, json, contentType]) => {
  // A run in progress clears the panel first; that is not a run to remember.
  if (raw === null && json === null) return;
  const run: CachedGroupRun = { raw, json, contentType };
  const serialised = JSON.stringify(run);
  // Restoring is not running: re-writing here would move this record to the
  // front of the eviction queue every time it was merely looked at.
  if (serialised === heldRun) return;
  heldRun = serialised;
  saveLastRun(lastRunKey.value, run);
});

/** A group still wearing its fallback name has to be named before saving. */
const UNTITLED_PATTERN = /^Untitled group \d+$/;
const needsName = computed(() => isScratch.value && UNTITLED_PATTERN.test(queryGroupName.value.trim()));

/* ------------------------------------------------------------------ *
 * Unsaved edits to a saved group
 *
 * A saved group's edits stay on the canvas until Save writes a version, and a
 * browser-local draft keeps them while the author is away (see "The draft"
 * below). The screen has to know they exist: to enable Save only when there is
 * something to save, to say so in the save bar, and to run the canvas as a
 * draft rather than the saved version.
 *
 * "Changed" is a comparison with what was loaded: the payload the canvas would
 * save, plus where its nodes sit. The baseline is taken after each version is
 * put on the canvas (`versions.loadCount`), two ticks later so the canvas has
 * settled its node positions first.
 * ------------------------------------------------------------------ */

const canvasFingerprint = computed(() => {
  try {
    return JSON.stringify({
      graph: graph.toFlatPayload(),
      // A display label is saved in the canvas snapshot, not the payload.
      labels: graph.currentGraphState.value.nodes.map((node) => [node.id, authoredNodeLabel(node) ?? '']),
      at: nodes.value.map((node) => [node.id, Math.round(node.position?.x ?? 0), Math.round(node.position?.y ?? 0)]),
    });
  } catch {
    return null;
  }
});

const savedFingerprint = ref<string | null>(null);

watch(versions.loadCount, async () => {
  // A queued draft write would now read the version just loaded, not the edits.
  groupDraft.cancelDraftSave();
  savedFingerprint.value = null;
  await nextTick();
  await nextTick();
  // A version with old Start ports differs from what a save would write, so it
  // opens with Save available.
  savedFingerprint.value = versions.legacyStartPortsConverted.value.length > 0
    ? 'legacy-start-ports'
    : canvasFingerprint.value;
  await untangleOpenedVersion();
  draftOwnerId.value = isScratch.value ? null : (queryGroupId.value || null);
  resetCanvasHistory();
  // After the reset, so restoring a draft is itself a step that can be undone.
  offerStoredDraft();
});

/**
 * A version that opens with nodes on top of each other, or with no saved
 * canvas at all (a new group, or one a seed or an import wrote), is laid out at
 * once. The new positions are how the canvas shows it, not an edit the author
 * made, so the baseline moves with them; the next save keeps them.
 */
async function untangleOpenedVersion() {
  const measured = await waitForMeasuredNodes();
  if (!measured) return;
  const neverDrawn = !currentGraphState.value.version?.canvasData;
  if (!neverDrawn && !hasOverlaps(nodes.value as CanvasBox[])) {
    clearToolbar();
    return;
  }
  /*
   * A narrow canvas column gets the tight left-to-right chain. Not top to
   * bottom, which would fit better: it moves every handle to the top and
   * bottom of its node, and a canvas that changes where you drag edges from
   * just because it was opened is a surprise.
   */
  const surface = canvasContainerRef.value?.getBoundingClientRect();
  const narrow = !!surface && surface.width < 720;
  // A canvas never drawn before has no handle sides to keep, so it takes the
  // author's layout whatever the width.
  autoLayoutCanvas(narrow && !neverDrawn ? 'compact' : layoutPresetId.value, { quiet: true, remember: false });
  await nextTick();
  if (versions.legacyStartPortsConverted.value.length === 0) savedFingerprint.value = canvasFingerprint.value;
}

/** VueFlow measures nodes a frame or two after they render. */
async function waitForMeasuredNodes(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return false;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
    const all = nodes.value as CanvasBox[];
    if (all.length > 0 && all.every((node) => (node.dimensions?.width ?? 0) > 0)) return true;
  }
  return false;
}

/*
 * A node grows when a query is assigned or its label gets longer, and then
 * covers whatever stands to its right. Its first measurement is not growth:
 * an opened version is handled above.
 */
const lastWidths = new Map<string, number>();
function onNodesChange(changes: Array<{ type: string; id?: string; dimensions?: { width?: number } }>) {
  for (const change of changes) {
    if (change.type !== 'dimensions' || !change.id) continue;
    const width = change.dimensions?.width ?? 0;
    const before = lastWidths.get(change.id);
    lastWidths.set(change.id, width);
    if (!before || width <= before) continue;
    const moved = pushApartFrom(nodes.value as CanvasBox[], change.id);
    if (moved.size === 0) continue;
    for (const node of nodes.value) {
      const x = moved.get(node.id);
      if (x !== undefined) node.position = { ...node.position, x };
    }
    dropStaleEdgeRoutes();
  }
}

const hasUnsavedEdits = computed(() =>
  !isScratch.value
  && savedFingerprint.value !== null
  && canvasFingerprint.value !== savedFingerprint.value,
);

/* ------------------------------------------------------------------ *
 * The draft
 *
 * Edits to a saved group are kept in the browser as a draft of that group,
 * the way a query's are: leaving, reloading or opening another version does
 * not lose them, so nothing has to ask before it goes. The draft records the
 * version it was made on. Coming back to that version puts the draft back on
 * the canvas; coming back to another one offers to.
 * ------------------------------------------------------------------ */

interface GroupDraftBody {
  versionId: string | null;
  graphState: QueryGroupGraphState;
  canvasData: string | null;
}

/**
 * The group the draft belongs to. Set once a version is on the canvas, not when
 * the id changes, so an edit queued for the last group is written to that one.
 */
const draftOwnerId = ref<string | null>(null);

const groupDraft = useEntityDraft<GroupDraftBody>({
  section: 'group',
  id: () => draftOwnerId.value,
  enabled: () => !isScratch.value && !!draftOwnerId.value,
  libraryId: () => queryGroupLibraryId.value || null,
  name: () => queryGroupName.value,
  description: () => queryGroupDescription.value || null,
  editorBody: () => ({
    versionId: versions.selectedVersionId.value,
    graphState: graph.currentGraphState.value,
    canvasData: graph.serializeCanvasSnapshot(),
  }),
  applyBody: (body) => {
    graph.applyGraphState({
      ...body.graphState,
      version: { ...body.graphState.version, canvasData: body.canvasData ?? null },
    });
    io.resetDrafts();
  },
  matchesSaved: () => !hasUnsavedEdits.value,
  fingerprint: () => `${versions.selectedVersionId.value ?? ''}|${canvasFingerprint.value ?? ''}`,
});

watch(canvasFingerprint, () => {
  if (savedFingerprint.value !== null) groupDraft.scheduleDraftSave();
});

// The id changes before the next group's canvas loads: write the edit now.
watch(queryGroupId, () => groupDraft.flushDraft(), { flush: 'sync' });

const storedDraftBody = computed(() => {
  const body = groupDraft.openDraft.value?.body as GroupDraftBody | undefined;
  return body && typeof body === 'object' && body.graphState ? body : null;
});

/** After a version opens: put its draft back, or say where the draft is. */
function offerStoredDraft() {
  const body = storedDraftBody.value;
  if (!body) return;
  const selected = versions.selectedVersionId.value;
  if (!body.versionId || body.versionId === selected) {
    groupDraft.restoreDraft();
    return;
  }
  const label = versionOptions.value.find((option) => option.value === body.versionId)?.label;
  if (!label) return;
  toast.info(`You have unsaved edits on ${label}. Editing this version replaces them.`, {
    duration: 10000,
    action: { label: `Open ${label}`, onClick: () => handleSelectedVersionChange(body.versionId) },
  });
}

/**
 * The draft's edit count, so an undo back to an earlier canvas counts as that
 * edit. Never fewer than one while changed: the first edit is written to the
 * draft after the debounce.
 */
const unsavedEditCount = computed(() => (hasUnsavedEdits.value
  ? Math.max(1, groupDraft.editCount.value)
  : 0));

/** Put the version on screen back, and throw the draft away. */
async function discardEdits() {
  const groupId = queryGroupId.value;
  const versionId = versions.selectedVersionId.value;
  if (!groupId || !versionId) return;
  groupDraft.cancelDraftSave();
  groupDraft.removeDraft();
  try {
    await versions.loadVersionById(groupId, versionId);
  } catch (error) {
    console.error('[QueryGroupWorkArea] Failed to discard edits', error);
    toast.error('Could not reload the saved version');
  }
}

const runTitle = computed(() => {
  if (isNewQueryGroup.value || isScratch.value) return 'Run the canvas as it stands. Nothing is saved.';
  if (hasUnsavedEdits.value) {
    return 'Run the canvas with your unsaved edits. No version is saved.';
  }
  return 'Run this query group';
});

const canSave = computed(() => {
  if (isSavingVersion.value || isSaving.value) return false;
  // An empty canvas is nothing to save; the start and end nodes are
  // structural and are there before anything has been drawn.
  if (isScratch.value) return graph.currentGraphState.value.nodes.some((node) => node.kind !== 'start' && node.kind !== 'end');
  // A version identical to the one on screen is not worth minting.
  return !!queryGroupId.value && hasUnsavedEdits.value;
});

const detailsPanelRef = ref<InstanceType<typeof EntityDetailsPanel> | null>(null);

function promptForNameInDetails() {
  activeResultsTab.value = 'details';
  toast.info('Give it a name in the Details tab, then save');
  void nextTick(() => detailsPanelRef.value?.focusName());
}

const detailsProps = computed(() => ({
  name: queryGroupName.value,
  description: queryGroupDescription.value,
  isScratch: isScratch.value,
  libraryName: activeLibraryName.value,
  entityId: isScratch.value ? null : (queryGroupId.value || null),
  entityNoun: 'group',
  taggableKind: 'queryGroup' as const,
  // A group has no backend of its own — every execution node carries one — and
  // nothing detects a canvas's inputs and outputs the way the validator does
  // for SPARQL.
  showBackend: false,
  showSignature: false,
  versionOptions: versionOptions.value.map((option) => ({
    value: option.value,
    // The panel writes the "v" itself, as it does for a query's numbers.
    label: option.label.replace(/^v/, ''),
    comment: versionMetadata.value[option.value]?.comment ?? null,
    dateModified: versionMetadata.value[option.value]?.dateModified ?? null,
    createdBy: versionMetadata.value[option.value]?.createdBy ?? null,
  })),
  ...(isScratch.value ? {} : queryGroupStamps.value),
  selectedVersion: selectedVersionId.value,
  // What the group record points at, not what the canvas happens to be
  // showing: "current" is what a caller that names no version gets, and
  // reading an older one does not change that.
  currentVersion: versions.currentVersionId.value,
  // A scratch group has no server entity to point at anything.
  canSetCurrentVersion: !isScratch.value,
  canAnnotateVersions: !isScratch.value && !!queryGroupId.value,
  canCompareVersions: !isScratch.value && versionOptions.value.length > 1,
  // The draft row stands for the edits on the canvas; clicking it does nothing
  // more, because they are already what the canvas shows.
  editCount: unsavedEditCount.value,
  draftSavedAt: groupDraft.locallySavedAt.value ?? groupDraft.openDraft.value?.updatedAt ?? null,
  draftSelected: unsavedEditCount.value > 0,
  createdAt: isScratch.value
    ? null
    : (queryGroupsStore.queryGroups.value.find((group) => group.id === queryGroupId.value)?.dateCreated
      ?? queryGroupStamps.value.createdAt
      ?? null),
  canDelete: !isScratch.value && !!queryGroupId.value,
  deleting: isSaving.value,
}));

/**
 * Point the group at one of its versions — where the Edit-details dialog's
 * Current Version dropdown would have been had a group ever had one, and the
 * same control the query screen's Details tab carries.
 *
 * The canvas keeps showing whatever it was showing: choosing what callers get
 * is not a request to read that version, and clicking the row beside the
 * button is there for when it is.
 */
async function setCurrentVersion(versionId: string) {
  const groupId = queryGroupId.value;
  if (!versionId || isScratch.value || !groupId || versionId === versions.currentVersionId.value) return;

  const previous = versions.currentVersionId.value;
  const versionNumber = versionMetadata.value[versionId]?.versionNumber ?? null;
  versions.setCurrentVersion(versionId);

  try {
    await queryGroupsStore.updateQueryGroup(groupId, { currentVersion: versionId });
    toast.success(
      versionNumber ? `v${versionNumber} is now the current version` : 'Current version updated',
    );
  } catch (error) {
    versions.setCurrentVersion(previous);
    const message = error instanceof Error ? error.message : 'Failed to set the current version';
    console.error('[QueryGroupWorkArea] Failed to set the current version', error);
    toast.error(message);
  }
}

/*
 * The note on a version, written from the row that displays it — the same
 * decision as the query screen's, for the same reason: Save is one click, and
 * the comment belongs where it is read rather than in a prompt in front of the
 * button. Optimistic, with the old note put back if the write fails.
 */
async function annotateVersion({ value, comment }: { value: string; comment: string | null }) {
  const groupId = queryGroupId.value;
  const meta = versionMetadata.value[value];
  if (!groupId || isScratch.value || !meta) return;

  const previous = meta.comment ?? null;
  const apply = (next: string | null) => {
    const entry = versionMetadata.value[value];
    if (entry) versionMetadata.value = { ...versionMetadata.value, [value]: { ...entry, comment: next } };
  };
  apply(comment);

  try {
    await queryGroupsStore.annotateQueryGroupVersion(groupId, meta.version, comment);
  } catch (error) {
    apply(previous);
    console.error('[QueryGroupWorkArea] Failed to save the version note', error);
    toast.error('Failed to save the note');
  }
}

/**
 * Save a scratch group: create the entity in the active library, then give
 * it the canvas as v1. The same two requests the creation dialog used to make,
 * minus the dialog.
 */
async function saveScratch(name: string) {
  const libraryId = activeLibraryId.value;
  if (!libraryId) {
    toast.error('Select a library before saving');
    return;
  }
  const scratchRecordId = props.scratchId!;
  flushScratch();

  let payload;
  try {
    payload = io.buildVersionCreatePayload({ versionComment: null });
  } catch (error: unknown) {
    toast.error(error instanceof Error ? error.message : 'Unable to serialize the canvas');
    throw error;
  }

  let created;
  try {
    created = await queryGroupsStore.createQueryGroupFromForm({
      name,
      description: queryGroupDescription.value || null,
      isPartOf: libraryId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save';
    toast.error(`Could not save “${name}”: ${message}`);
    throw error;
  }

  // The group exists but has no version yet. A failure here leaves the scratch
  // record exactly where it is — the canvas is never the thing that gets lost.
  try {
    await apiClient.createQueryGroupVersion(created.id, payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save';
    toast.error(`Created “${name}” but could not save its first version: ${message}`);
    throw error;
  }

  // The sets made against the scratch id follow the group to its server id;
  // see the same move in QueryWorkArea.saveScratch.
  argumentSetDrafts.rekeyTarget(scratchRecordId, created.id);
  draftsStore.remove(scratchRecordId);
  toast.success(`Saved “${name}” as v1`);
  emit('scratch-saved', { id: created.id, name, libraryId });
}

/*
 * Save. It takes nothing: the bar collects no note and no name.
 */
async function save() {
  if (isSavingVersion.value || !canSave.value) return;
  /*
   * Refused before anything is sent when one node cannot be written - no query,
   * no backend. The node is selected and its inspector opened, so the author
   * lands on the field to fill in rather than on a toast that has gone.
   */
  try {
    io.buildVersionCreatePayload({ versionComment: null });
  } catch (error) {
    if (error instanceof CanvasNodeError) {
      toast.error(error.message);
      activeResultsTab.value = 'editor';
      graph.selectNode(error.nodeId);
      return;
    }
  }
  const blocking = liveIssues.value.filter((issue) => issue.level === 'error');
  const versionBefore = versions.selectedVersionId.value;
  isSavingVersion.value = true;
  try {
    if (isScratch.value) {
      await saveScratch(queryGroupName.value.trim() || 'Untitled group');
    } else {
      /*
       * A new version starts with no note. `versionComment` mirrors the loaded
       * version's, so carrying it over would caption the new version with
       * something written about a different one.
       */
      versionComment.value = '';
      // Gone before the new version loads, so it is not offered back.
      groupDraft.cancelDraftSave();
      groupDraft.removeDraft();
      await saveQueryGroup();
      // `saveQueryGroup` reports its own failure and returns; nothing was saved.
      if (versions.selectedVersionId.value === versionBefore) {
        groupDraft.persistDraft();
        return;
      }
    }
    /*
     * Saved, but not runnable. A version is kept even so - it is the author's
     * work - but saying nothing here is how a group came to be saved, run, and
     * do nothing visible at all.
     */
    if (blocking.length > 0) {
      toast.warning?.(
        `Saved, but this group cannot run yet: ${blocking[0].message}`
          + (blocking.length > 1 ? ` (and ${blocking.length - 1} more)` : ''),
      );
      focusValidationIssue(blocking[0]);
    }
  } catch (error) {
    console.error('[QueryGroupWorkArea] Save failed', error);
  } finally {
    isSavingVersion.value = false;
  }
}

/*
 * Identity autosave for a saved group. Name and description are properties
 * of the entity rather than of a version, so the Details fields save directly —
 * exactly what the Edit dialog did, minus the dialog.
 */
let identitySaveHandle: ReturnType<typeof setTimeout> | null = null;
watch([queryGroupName, queryGroupDescription], () => {
  if (isScratch.value || !queryGroupId.value || isLoading.value || isNewQueryGroup.value) return;
  if (identitySaveHandle) clearTimeout(identitySaveHandle);
  identitySaveHandle = setTimeout(() => {
    identitySaveHandle = null;
    void submitMetadata({
      name: queryGroupName.value,
      description: queryGroupDescription.value || null,
    });
  }, 600);
});

/*
 * The Code tab.
 *
 * `POST /execute` with the group's id — the call Execute makes, built from the
 * same argument state, so the snippet and the button send the same body. A
 * group carries no `backendId`: each execution node names its own, and the
 * endpoint rejects the field for group targets.
 */
const executeUrl = computed(
  () => `${String(config.public.apiBaseUrl).replace(/\/$/, '')}/execute`,
);

/*
 * Two ways to pass the same values — a stored set version by id, or the values
 * inline. `POST /execute` takes either and rejects both together; neither is
 * the privileged one, so the tab offers the choice rather than making it. A
 * group carries no limits or offsets: the endpoint rejects them for group
 * targets, since a DAG has no single query to apply them to.
 */
const codeVariants = computed<CodeSnippetVariant[]>(() => {
  const targetId = queryGroupId.value || '<query-group-id>';
  const list: CodeSnippetVariant[] = [];

  const argumentSetId = argumentSetsState.executionArgumentSetId.value;
  if (argumentSetId) {
    list.push({
      id: 'stored',
      label: 'Stored set',
      note: 'Runs the argument set version by id. The values live in the library, frozen — the same call returns the same rows tomorrow.',
      request: {
        method: 'POST',
        url: executeUrl.value,
        body: { targetId, argumentSetIds: [argumentSetId] },
      },
    });
  }

  const inline = argumentSetsState.visibleValuesPayload();
  const inlineBody: Record<string, unknown> = { targetId };
  if (inline?.arguments?.length) inlineBody.arguments = inline.arguments;

  list.push({
    id: 'inline',
    label: 'Inline values',
    note: inputTuples.value.length
      ? 'Sends the values with the call. Nothing is saved in the library, so the caller can pass whatever it likes.'
      : 'This group takes no start tuples, so the call carries no arguments.',
    request: { method: 'POST', url: executeUrl.value, body: inlineBody },
  });

  return list;
});

/** Opens on whichever way Execute is currently running it. */
const codeDefaultVariantId = computed(() =>
  argumentSetsState.executionArgumentSetId.value ? 'stored' : 'inline',
);

const codeUnavailable = computed(() =>
  isNewQueryGroup.value || !queryGroupId.value
    ? 'This query group has not been saved yet — save it to get a callable id.'
    : null,
);

/** The group's start tuples: what a caller has to supply to run it. */
const codeArguments = computed<CodeSnippetArgument[]>(() =>
  inputTuples.value.map((tuple, index) => ({
    name: tuple.label || `tuple ${index + 1}`,
    detail: tuple.variables.map((variable) => variable.name).filter(Boolean).join(', '),
  })),
);

/**
 * The subject a test would name, or null while there is nothing to name.
 *
 * A test points at a saved entity, so a scratch group has no tests and can
 * acquire none — which is why the tab is absent rather than empty, the same
 * rule the rules screen follows. `useTestsSurface` adds the second absence: a
 * build with the feature off has no tests to list either.
 */
const { testSubject } = useTestsSurface();
const testSubjectId = testSubject(() => (isScratch.value ? null : queryGroupId.value));

const inspectorTabs = computed<InspectorTab[]>(() => [
  { id: 'details', label: 'Details' },
  { id: 'editor', label: 'Editor' },
  { id: 'arguments', label: 'Arguments' },
  { id: 'results', label: 'Results' },
  { id: 'code', label: 'Code' },
  { id: 'tests', label: 'Tests', hidden: !testSubjectId.value },
]);

const transferDialogOpen = ref(false);
const transferMode = ref<'clone' | 'move'>('clone');
const libraryOptions = computed(() =>
  (librariesStore.visibleLibraries.value ?? []).map((library) => ({ id: library.id, name: library.name })),
);

const requestCloneQueryGroup = () => {
  transferMode.value = 'clone';
  transferDialogOpen.value = true;
};

const requestMoveQueryGroup = () => {
  transferMode.value = 'move';
  transferDialogOpen.value = true;
};

const handleTransferSubmit = async (payload: { name?: string; libraryId: string }) => {
  if (transferMode.value === 'clone') {
    await cloneQueryGroup(payload);
  } else {
    await moveQueryGroup({ libraryId: payload.libraryId });
  }
};

const handleSelectIoEntity = (payload: { entityId: string; parentNodeId?: string | null }) => {
  if (payload.parentNodeId) {
    graph.selectNode(payload.parentNodeId);
  }
  graph.selectIoEntity(payload.entityId, payload.parentNodeId ?? null);
};

/*
 * Undo and redo for every canvas edit: a node added or deleted, an edge drawn,
 * a query assigned, a node dragged. A change is recorded once the canvas has
 * been still for a moment, so a drag or a run of typing is one step. Opening
 * a version starts the history again.
 */
type CanvasSnapshot = {
  key: string;
  state: QueryGroupGraphState;
  nodes: typeof nodes.value;
  edges: typeof edges.value;
  inputTuples: TupleDefinition[];
};

const HISTORY_SETTLE_MS = 400;
const canvasHistory = createSnapshotHistory<CanvasSnapshot>();
/** Bumped on every history change, so the toolbar buttons re-read it. */
const historyTick = ref(0);
const canUndo = computed(() => historyTick.value >= 0 && canvasHistory.canUndo());
const canRedo = computed(() => historyTick.value >= 0 && canvasHistory.canRedo());
let historyReady = false;
let historyHandle: ReturnType<typeof setTimeout> | null = null;

function takeCanvasSnapshot(): CanvasSnapshot | null {
  const key = canvasFingerprint.value;
  if (key === null) return null;
  return {
    key,
    state: currentGraphState.value,
    nodes: nodes.value.map((node) => ({ ...node, position: { ...node.position } })),
    edges: edges.value.map((edge) => ({ ...edge })),
    inputTuples: JSON.parse(JSON.stringify(inputTuples.value)) as TupleDefinition[],
  };
}

function recordCanvasChange() {
  if (historyHandle) {
    clearTimeout(historyHandle);
    historyHandle = null;
  }
  if (!historyReady) return;
  const snapshot = takeCanvasSnapshot();
  if (snapshot && canvasHistory.record(snapshot)) historyTick.value += 1;
}

function resetCanvasHistory() {
  if (historyHandle) clearTimeout(historyHandle);
  historyHandle = null;
  canvasHistory.reset(takeCanvasSnapshot());
  historyReady = true;
  historyTick.value += 1;
}

watch(canvasFingerprint, () => {
  if (!historyReady) return;
  if (historyHandle) clearTimeout(historyHandle);
  historyHandle = setTimeout(recordCanvasChange, HISTORY_SETTLE_MS);
});

watch(versions.loadCount, () => {
  // The canvas is replaced; nothing before it can be undone into it.
  historyReady = false;
});

// A scratch group has no version to load, so its history starts once it is read.
watch(() => props.scratchId, async () => {
  if (!props.scratchId) return;
  await nextTick();
  await nextTick();
  if (isScratch.value) resetCanvasHistory();
}, { immediate: true });

function applyCanvasSnapshot(snapshot: CanvasSnapshot) {
  graph.clearSelection();
  currentGraphState.value = snapshot.state;
  nodes.value = snapshot.nodes.map((node) => ({ ...node, position: { ...node.position } }));
  edges.value = snapshot.edges.map((edge) => ({ ...edge }));
  inputTuples.value = JSON.parse(JSON.stringify(snapshot.inputTuples)) as TupleDefinition[];
}

function undoCanvas(): boolean {
  recordCanvasChange();
  const snapshot = canvasHistory.undo();
  if (!snapshot) return false;
  applyCanvasSnapshot(snapshot);
  historyTick.value += 1;
  return true;
}

function redoCanvas(): boolean {
  recordCanvasChange();
  const snapshot = canvasHistory.redo();
  if (!snapshot) return false;
  applyCanvasSnapshot(snapshot);
  historyTick.value += 1;
  return true;
}

/* A delete is one key press away and takes its edges with it, so its toast offers the undo too. */
const deleteWithUndo = (what: 'Node' | 'Edge', run: () => boolean): boolean => {
  recordCanvasChange();
  if (!run()) return false;
  recordCanvasChange();
  toast.success(`${what} deleted`, {
    action: { label: 'Undo', onClick: () => undoCanvas() },
    duration: 8000,
  });
  return true;
};

const handleDeleteNode = (nodeId: string) => {
  deleteWithUndo('Node', () => graph.deleteNode(nodeId));
};

const handleDeleteEdge = (edgeId: string) => {
  deleteWithUndo('Edge', () => graph.deleteEdge(edgeId));
};

/**
 * Selecting something on the canvas is how you ask to edit it, so the
 * inspector follows the click to the Editor tab rather than leaving the
 * selection's fields one tab away. Deferred a tick for the same reason edge
 * creation defers it: switching tabs while the canvas element still holds
 * focus trips reka's aria-hidden guard.
 */
const showEditorTab = () => {
  setTimeout(() => {
    activeResultsTab.value = 'editor';
  }, 0);
};

const onNodeClick = (event: { node: Node }) => {
  graph.selectNode(event.node.id);
  showEditorTab();
};

const onEdgeClick = (event: { edge: Edge }) => {
  graph.selectEdge(event.edge.id);
  showEditorTab();
};

const onPaneClick = () => {
  graph.clearSelection();
  nodeContextMenu.value = null;
  layoutMenuOpen.value = false;
};

/**
 * Right-click menu for a canvas node. Positioned against the canvas element
 * rather than the page, so it stays put when the surrounding layout scrolls.
 */
const nodeContextMenu = ref<{ nodeId: string; x: number; y: number } | null>(null);

const onNodeContextMenu = ({ event, node }: NodeMouseEvent) => {
  event.preventDefault();
  const kind = (node.data as { kind?: unknown } | undefined)?.kind
    ?? currentGraphState.value.nodes.find(candidate => candidate.id === node.id)?.kind;
  // Start and end nodes cannot be deleted or duplicated, so offering a menu
  // whose every item is a no-op would just be a dead end.
  if (kind === 'start' || kind === 'end') {
    nodeContextMenu.value = null;
    return;
  }
  // A context menu only ever fires from a right-click, never a touch.
  const mouseEvent = event as MouseEvent;
  const bounds = canvasContainerRef.value?.getBoundingClientRect();
  nodeContextMenu.value = {
    nodeId: node.id,
    x: mouseEvent.clientX - (bounds?.left ?? 0),
    y: mouseEvent.clientY - (bounds?.top ?? 0),
  };
};

const duplicateContextNode = () => {
  const menu = nodeContextMenu.value;
  nodeContextMenu.value = null;
  if (!menu) return;
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;
  if (graph.duplicateNode(menu.nodeId, newNodeId)) {
    graph.selectNode(newNodeId);
    toast.success('Node duplicated');
  }
};

const deleteContextNode = () => {
  const menu = nodeContextMenu.value;
  nodeContextMenu.value = null;
  if (!menu) return;
  deleteWithUndo('Node', () => graph.deleteNode(menu.nodeId));
};

const handleKeyDown = (event: KeyboardEvent) => {
  // Ignore when typing in inputs/textareas/contenteditable to avoid swallowing Backspace/Delete
  const target = event.target as HTMLElement | null;
  const inEditable = !!target && (
    target.closest('input, textarea, [contenteditable="true"]') !== null ||
    (target as any).isContentEditable === true
  );
  if (inEditable) {
    return;
  }

  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === 'z') {
    if (event.shiftKey ? redoCanvas() : undoCanvas()) event.preventDefault();
    return;
  }
  if (event.ctrlKey && !event.metaKey && key === 'y') {
    if (redoCanvas()) event.preventDefault();
    return;
  }

  // Check if Delete or Backspace key is pressed
  if (event.key === 'Delete' || event.key === 'Backspace') {
    // Prevent default behavior (like browser back navigation on Backspace)
    event.preventDefault();

    // Read the selection first: deleting it clears it, which is how the
    // feedback below used to find nothing to name and never showed.
    const selection = graph.selectedCanvasDetail.value;
    if (selection?.type !== 'node' && selection?.type !== 'edge') return;
    deleteWithUndo(selection.type === 'node' ? 'Node' : 'Edge', () => graph.deleteSelected());
  }
};

const toVueFlowEdge = (edge: GraphEdgeState): Edge => ({
  id: edge.id,
  source: edge.source,
  target: edge.target,
  animated: edge.flowType === 'CONTROL_FLOW',
  data: {
    flowType: edge.flowType,
    sourceOutputId: edge.sourceOutputId,
    targetInputId: edge.targetInputId,
  },
});

let nodeIdCounter = nodes.value.length + 1;
let edgeIdCounter = edges.value.length + 1;

watch(
  () => nodes.value.length,
  (length) => {
    nodeIdCounter = Math.max(nodeIdCounter, length + 1);
  },
);

watch(
  () => edges.value.length,
  (length) => {
    edgeIdCounter = Math.max(edgeIdCounter, length + 1);
  },
);

/**
 * Draw a node the toolbar has just added to the graph state, and select it.
 *
 * Call this *after* the node is in `currentGraphState`: the row it lands on is
 * counted from the execution nodes the state holds.
 *
 * The canvas data is derived from the graph node rather than written out beside
 * it. Each of these four adds used to assemble that object by hand, which meant
 * every node kind had to remember `kind` — and the canvas component defaults a
 * missing one to `query`, so forgetting it produced a node titled "Query Node"
 * rather than an error. A ruleset node read that way until #379.
 *
 * The dynamic node's data has been missing `kind` all along and never showed
 * it: adding one provokes a refresh of every canvas node out of the graph
 * state, and that refresh lands before the node is first painted. Sampled every
 * 100ms from the click, it never once read "Query Node" — while a ruleset node
 * added the same way read it indefinitely, because nothing refreshed it. A
 * canvas that says what its nodes are only while an unrelated refresh happens
 * to fire is one edit away from not saying it at all, which is why this is one
 * function now rather than four.
 */
/*
 * Every node this toolbar adds starts with an empty `label`, because nobody has
 * named it yet. The five buttons used to seed it with the kind's own name, which
 * is what a node with no name is *called* rather than a name it has — and while
 * that was true of every node, the inspector's "Display label" field could not
 * win over it and renaming a node changed nothing on the canvas. What a node is
 * called is `canvasNodeLabel`'s answer, and it draws the same card as before for
 * a node still carrying no name of its own.
 */
const drawAddedNode = (graphNode: GraphNodeState, position?: { x: number; y: number }) => {
  const executionNodeCount = currentGraphState.value.nodes.filter(
    node => node.kind === 'query' || node.kind === 'dynamic' || node.kind === 'ruleset' || node.kind === 'patch',
  ).length;

  const data = buildCanvasNodeData(graphNode, currentGraphState.value.iriMap);

  nodes.value.push({
    id: graphNode.id,
    // The same type and handle sides the graph loader gives a node: a node added
    // here used to come back as a plain default box with top and bottom handles,
    // which is one canvas drawn to two conventions.
    type: 'query-group-node',
    // The way the rest of the canvas runs, so every node joins the same way.
    ...handlesFor(canvasDirectionOf(nodes.value)),
    position: position ?? { x: 300, y: 80 + (executionNodeCount - 1) * 180 },
    label: data.label,
    deletable: true,
    data,
  });

  graph.selectNode(graphNode.id);
  void nextTick(() => revealNode(graphNode.id));
};

/**
 * Pan to a node the toolbar placed outside the view, at the current zoom.
 * A new node lands below the others, and with a few of them that is off
 * screen, where it looks as if the button did nothing.
 */
const revealNode = (nodeId: string) => {
  const flow = vueFlowRef.value;
  const node = nodes.value.find((entry) => entry.id === nodeId);
  const viewport = flow?.getViewport?.();
  const size = flow?.dimensions;
  if (!flow?.setCenter || !node || !viewport || !size?.width || !size?.height) return;
  const screenX = node.position.x * viewport.zoom + viewport.x;
  const screenY = node.position.y * viewport.zoom + viewport.y;
  const margin = 40;
  const visible = screenX > margin && screenX < size.width - margin
    && screenY > margin && screenY < size.height - margin;
  if (visible) return;
  flow.setCenter(node.position.x + 120, node.position.y + 40, { zoom: viewport.zoom, duration: 300 });
};

const addQueryNode = () => {
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;

  const newGraphNode: GraphNodeState = {
    id: newNodeId,
    kind: 'query',
    label: '',
    queryId: null,
    queryVersionId: null,
    queryEntityId: null,
    backendId: null,
    inputs: [],
    outputs: [],
  };

  currentGraphState.value = {
    ...currentGraphState.value,
    nodes: [...currentGraphState.value.nodes, newGraphNode],
  };

  drawAddedNode(newGraphNode);
  toast.success('Query node added');
};

const addDynamicQueryNode = () => {
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;

  const newGraphNode: GraphNodeState = {
    id: newNodeId,
    kind: 'dynamic',
    label: '',
    queryId: null,
    queryVersionId: null,
    queryEntityId: null,
    backendId: null,
    inputs: [],
    outputs: [],
  };

  currentGraphState.value = {
    ...currentGraphState.value,
    nodes: [...currentGraphState.value.nodes, newGraphNode],
  };

  drawAddedNode(newGraphNode);
  toast.success('Dynamic query node added');
};

const addRulesetNode = () => {
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;

  const newGraphNode: GraphNodeState = {
    id: newNodeId,
    kind: 'ruleset',
    label: '',
    ruleSetId: null,
    ruleSetVersionId: null,
    inputs: [],
    outputs: [],
  };

  currentGraphState.value = {
    ...currentGraphState.value,
    nodes: [...currentGraphState.value.nodes, newGraphNode],
  };

  drawAddedNode(newGraphNode);
  toast.success('Ruleset node added');
};

/**
 * Add a node that derives what an update would change, without running it.
 *
 * Its two RDF outputs are minted here rather than at assignment, which is the
 * one thing that differs from every other node on this toolbar. They are the
 * node — a patch node with one port, or none, is not a partly-configured patch
 * node but a shape the server refuses (`NODE_PATCH_OUTPUT_PORTS_MISSING`) — and
 * they belong to the group rather than to any query version, so assigning,
 * changing or clearing the update leaves them and the edges that carry them
 * alone.
 */
const addPatchNode = () => {
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;
  const deletionsPortId = mintTempId('patch-deletions');
  const additionsPortId = mintTempId('patch-additions');

  const halves = [
    { id: deletionsPortId, label: 'deletions', description: 'Quads the update would remove' },
    { id: additionsPortId, label: 'additions', description: 'Quads the update would add' },
  ] as const;

  currentGraphState.value = {
    ...currentGraphState.value,
    ioEntities: {
      ...currentGraphState.value.ioEntities,
      ...Object.fromEntries(
        halves.map(half => [
          half.id,
          {
            id: half.id,
            kind: 'TriplesQuadsIO' as const,
            name: half.label,
            description: half.description,
            memberEntries: null,
            arity: null,
            origin: 'query-group' as const,
          },
        ]),
      ),
    },
  };

  const newGraphNode: GraphNodeState = {
    id: newNodeId,
    kind: 'patch',
    label: '',
    queryId: null,
    queryVersionId: null,
    queryEntityId: null,
    backendId: null,
    deletionsOutputId: deletionsPortId,
    additionsOutputId: additionsPortId,
    inputs: [],
    outputs: halves.map(half => ({
      id: half.id,
      label: half.label,
      entityType: 'TriplesQuadsIO' as const,
      direction: 'output' as const,
      origin: 'query-group' as const,
      resolved: true,
    })),
  };

  currentGraphState.value = {
    ...currentGraphState.value,
    nodes: [...currentGraphState.value.nodes, newGraphNode],
  };

  for (const half of halves) {
    registerRdfIoEntity({
      id: half.id,
      name: half.label,
      description: half.description,
      ioType: 'output',
    });
  }

  drawAddedNode(newGraphNode);
  toast.success('Patch node added');
};

const onConnect = (params: Connection) => {
  if (!params.source || !params.target) {
    toast.error('Invalid connection: missing source or target');
    return;
  }

  const sourceNode = currentGraphState.value.nodes.find((n) => n.id === params.source);
  const targetNode = currentGraphState.value.nodes.find((n) => n.id === params.target);

  if (!sourceNode || !targetNode) {
    toast.error('Invalid connection: source or target node not found');
    return;
  }

  const recommendation = recommendFlowType(sourceNode, targetNode);
  const newEdgeId = `urn:ui-temp:edge-${edgeIdCounter++}`;

  // Endpoint binding lives in the command layer, which binds only when exactly
  // one candidate fits and reports why when it cannot. Guessing here was how
  // the work area and the graph composable came to disagree.
  const { applied, diagnostics } = graph.connectNodes({
    edgeId: newEdgeId,
    sourceId: params.source,
    targetId: params.target,
    flowType: recommendation.defaultFlowType,
  });

  if (!applied) {
    toast.error(diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That connection is not allowed');
    return;
  }

  graph.selectEdge(newEdgeId);
  showEditorTab();

  let message = `Edge created with ${recommendation.defaultFlowType}`;
  if (recommendation.confidence === 'low') {
    message += ' (low confidence - please verify)';
  }
  toast.success(message);

  // An edge whose endpoints could not be chosen for it is a legal draft, but
  // the author has to be told it still needs a decision.
  const unresolved = [...diagnostics, ...(recommendation.warnings ?? []).map((message) => ({ level: 'warning' as const, code: 'recommendation', message }))]
    .filter((entry) => entry.level === 'warning')
    .map((entry) => entry.message);
  if (unresolved.length > 0) {
    setTimeout(() => {
      toast.warning(unresolved.join('; '));
    }, 500);
  }
};

/** How far to the right of its source a new step lands, and how far apart siblings stack. */
const STEP_OFFSET_X = 320;
const STEP_STACK_Y = 180;

/** Where a template's first column and first row land on a fresh canvas. */
const TEMPLATE_ORIGIN_X = 320;
const TEMPLATE_ORIGIN_Y = 80;

/**
 * Draw a whole starting shape, wiring included.
 *
 * The second half of the guided empty state. The command is the one act - a
 * template whose last edge was refused must leave nothing behind - so the ids
 * for every node and edge are minted up front and the canvas draws only what
 * came back applied.
 *
 * Positions come from the template rather than from `positionForStep`: that
 * helper reads where a source *landed* and stacks siblings off it, which is
 * right for one step at a time and wrong for a shape whose rows are the thing
 * being expressed. A fan-in drawn by stacking would put its two sources in the
 * order they were minted rather than the order they are read.
 */
const startFromTemplate = (template: CanvasTemplate) => {
  const nodeIds = template.steps.map(() => `urn:ui-temp:node-${nodeIdCounter++}`);
  const edgeIds = template.edges.map(() => `urn:ui-temp:edge-${edgeIdCounter++}`);

  const { applied, diagnostics, steps } = graph.applyTemplate({ template, nodeIds, edgeIds });

  if (!applied) {
    toast.error(
      diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That template could not be applied',
    );
    return;
  }

  steps.forEach((step, index) => {
    const placement = template.steps[index];
    drawAddedNode(step, {
      x: TEMPLATE_ORIGIN_X + placement.column * STEP_OFFSET_X,
      y: TEMPLATE_ORIGIN_Y + placement.row * STEP_STACK_Y,
    });
  });

  // The first step is what the author acts on next, so it keeps the selection
  // `drawAddedNode` hands to whichever node was drawn last.
  if (steps.length > 0) {
    graph.selectNode(steps[0].id);
  }
  showEditorTab();
  toast.success(`${template.label} added — ${template.steps.length} steps to fill in`);

  // Same delay and the same reason as `onConnect` and `addStep`: what the shape
  // leaves for the author is a second sentence, not a longer first one.
  const note = diagnostics.find((entry) => entry.code === 'template-ports-unbound');
  const unresolved = diagnostics.filter((entry) => entry.level === 'warning').map((entry) => entry.message);
  const followUp = [...(note ? [note.message] : []), ...unresolved];
  if (followUp.length > 0) {
    setTimeout(() => {
      toast.info(followUp.join('; '));
    }, 500);
  }
};

/**
 * Where a step drawn from `sourceId` goes: one column to its right, dropped
 * down a row at a time until the spot is free.
 *
 * A fan-out is the ordinary case — two steps from one source — and landing the
 * second exactly on the first would hide it under a node the author would then
 * have to drag off to find.
 */
const positionForStep = (sourceId: string) => {
  const source = nodes.value.find((node) => node.id === sourceId);
  if (!source) return undefined;

  const x = source.position.x + STEP_OFFSET_X;
  let y = source.position.y;
  while (nodes.value.some((node) => Math.abs(node.position.x - x) < 40 && Math.abs(node.position.y - y) < 120)) {
    y += STEP_STACK_Y;
  }
  return { x, y };
};

/**
 * Why the selected node cannot have a step added after it, or null when it can.
 *
 * Stated rather than merely disabling: "add step" with nothing selected is the
 * first thing anyone tries, and a greyed button that will not say why is a
 * feature the author concludes is broken.
 */
const addStepDisabledReason = computed(() => {
  const detail = selectedCanvasDetail.value;
  if (detail?.type !== 'node') return 'Select the step this one should follow';
  if (detail.node.kind === 'end') return 'Nothing runs after the group output';
  return null;
});

/*
 * Said before the click, not after: a query node cannot read the RDF a ruleset
 * or patch node emits, so the step it adds there only runs after it.
 */
const addStepTitle = computed(() => {
  const detail = selectedCanvasDetail.value;
  if (detail?.type === 'node' && (detail.node.kind === 'ruleset' || detail.node.kind === 'patch')) {
    return `Add a query node that runs after this ${detail.node.kind} node. A query cannot read its RDF output: `
      + 'to use it, draw an edge to a Ruleset node or the End node instead.';
  }
  return 'Add a query node fed by the selected one';
});

/**
 * The next step in a chain: a query node and the edge feeding it, in one click.
 *
 * The linear-pipeline shape on top of the DAG. Everything the canvas can
 * decide is decided — where it goes, which node feeds it, what the edge
 * carries — leaving the author on the one thing only they know, which is why
 * the new node is what ends up selected with the Editor tab open: the query
 * picker is the next thing under the cursor.
 *
 * The toast names the flow type because from a query node it is nearly always
 * "runs after": a step with no query yet has no query type for the recommender
 * to read, so the edge orders execution and carries nothing until the author
 * has chosen a query and set it. Saying which one it got is the difference
 * between a default and a surprise, and the second toast carries whatever the
 * command could not settle — including a recommendation its target's kind
 * forbade, which is the one an author is most likely to have expected.
 */
const addStep = () => {
  const detail = selectedCanvasDetail.value;
  if (detail?.type !== 'node' || addStepDisabledReason.value) return;

  const sourceId = detail.node.id;
  const newNodeId = `urn:ui-temp:node-${nodeIdCounter++}`;
  const newEdgeId = `urn:ui-temp:edge-${edgeIdCounter++}`;

  const { applied, diagnostics, flowType } = graph.addStep({
    sourceId,
    nodeId: newNodeId,
    edgeId: newEdgeId,
    label: '',
  });

  if (!applied) {
    toast.error(diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That step could not be added');
    return;
  }

  const step = currentGraphState.value.nodes.find((node) => node.id === newNodeId);
  if (step) {
    drawAddedNode(step, positionForStep(sourceId));
  }
  showEditorTab();
  toast.success(`Step added (${flowTypeLabel(flowType)})`);

  // Same delay and the same reason as `onConnect`: what the connection could
  // not settle is a second sentence, not a longer first one.
  const unresolved = diagnostics.filter((entry) => entry.level === 'warning').map((entry) => entry.message);
  if (unresolved.length > 0) {
    setTimeout(() => {
      toast.warning(unresolved.join('; '));
    }, 500);
  }
};

const updateNodeLabel = graph.updateNodeLabel;
const updateNodeBackend = graph.updateNodeBackend;
const updateNodeMediaType = graph.updateNodeMediaType;
/**
 * A flow type the endpoints cannot carry is refused by the command layer, and
 * the refusal has to be said out loud. `onConnect` already toasts the same
 * class of failure when a connection is rejected; a flow-type change was the
 * one path that swallowed it, so picking QUERY_ID on an edge into an ordinary
 * query node looked like it had worked and quietly had not.
 */
const updateEdgeFlowType = (edgeId: string, flowType: GraphEdgeState['flowType']) => {
  const { applied, diagnostics } = graph.updateEdgeFlowType(edgeId, flowType);
  if (!applied) {
    toast.error(
      diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That flow type is not allowed on this edge.',
    );
  }
};
const updateEdgeWhenEmpty = graph.updateEdgeWhenEmpty;
const updateEdgeVariableMappings = graph.updateEdgeVariableMappings;

const { layout: applyAutoLayout } = useAutoLayout();

/**
 * The layouts on offer. All four are dagre - the differences are the rank
 * direction and the ranker, which is what actually decides how a graph reads:
 * a linear pipeline wants a tight chain, a fan-out wants balanced ranks, and
 * a graph whose last steps should line up wants every node pushed as late as
 * its dependencies allow.
 */
const layoutPresets = [
  {
    id: 'flow-lr',
    label: 'Flow, left to right',
    hint: 'Balanced ranks. Best general choice.',
    options: { direction: 'LR' as const, ranker: 'network-simplex' as const, rankSep: 140, nodeSep: 70 },
  },
  {
    id: 'flow-tb',
    label: 'Flow, top to bottom',
    hint: 'Same ranks, stacked. Good for tall, narrow graphs.',
    options: { direction: 'TB' as const, ranker: 'network-simplex' as const, rankSep: 110, nodeSep: 80 },
  },
  {
    id: 'compact',
    label: 'Compact chain',
    hint: 'Keeps chains tight rather than spread out.',
    options: { direction: 'LR' as const, ranker: 'tight-tree' as const, rankSep: 100, nodeSep: 48 },
  },
  {
    id: 'align-ends',
    label: 'Align final steps',
    hint: 'Every step runs as late as it can, so outputs line up.',
    options: { direction: 'LR' as const, ranker: 'longest-path' as const, rankSep: 140, nodeSep: 70 },
  },
] as const;

type LayoutPresetId = (typeof layoutPresets)[number]['id'];

const LAYOUT_PRESET_STORAGE_KEY = 'sqlib:queryGroupLayoutPreset';

/*
 * Top to bottom until the author picks another. Most groups are short chains,
 * and a chain stacked in a column fits the canvas beside the inspector.
 */
const DEFAULT_LAYOUT_PRESET: LayoutPresetId = 'flow-tb';

const readStoredLayoutPreset = (): LayoutPresetId => {
  if (typeof window === 'undefined') return DEFAULT_LAYOUT_PRESET;
  try {
    const stored = window.localStorage.getItem(LAYOUT_PRESET_STORAGE_KEY);
    const match = layoutPresets.find((preset) => preset.id === stored);
    return match?.id ?? DEFAULT_LAYOUT_PRESET;
  } catch {
    // A blocked localStorage costs a remembered preference, nothing more.
    return DEFAULT_LAYOUT_PRESET;
  }
};

const layoutPresetId = ref<LayoutPresetId>(readStoredLayoutPreset());
const layoutMenuOpen = ref(false);
const activeLayoutPreset = computed(
  () => layoutPresets.find((preset) => preset.id === layoutPresetId.value) ?? layoutPresets[0],
);

/** Start and End are always present, so "empty" means no execution nodes. */
const canvasIsEmpty = computed(() =>
  currentGraphState.value.nodes.every((node) => node.kind === 'start' || node.kind === 'end'),
);

/**
 * Re-position nodes with dagre. Positions are canvas data, so this is a normal
 * unsaved edit - the user still has to save the version to keep it.
 */
const autoLayoutCanvas = (
  presetId: LayoutPresetId = layoutPresetId.value,
  options: { quiet?: boolean; remember?: boolean } = {},
) => {
  layoutMenuOpen.value = false;
  if (nodes.value.length === 0) return;
  const preset = layoutPresets.find((entry) => entry.id === presetId) ?? layoutPresets[0];
  // A layout the canvas chose for itself is not the author's preference.
  if (options.remember !== false) {
    layoutPresetId.value = preset.id;
    try {
      window.localStorage.setItem(LAYOUT_PRESET_STORAGE_KEY, preset.id);
    } catch {
      // See readStoredLayoutPreset: not remembering the choice is the whole cost.
    }
  }

  /*
   * The nodes carry the sizes VueFlow measured for them, and passing those to
   * dagre is what keeps ranks from colliding: Start and End are ~110px pills
   * while a query card is 220-320px wide and as tall as its label wraps, so a
   * single nominal box size puts cards on top of each other.
   */
  const { nodes: laidOut, edges: routedEdges } = applyAutoLayout(nodes.value, edges.value, {
    ...preset.options,
    withEdgePoints: true,
  });

  const laidOutById = new Map(laidOut.map((node) => [node.id, node]));
  for (const node of nodes.value) {
    const laid = laidOutById.get(node.id);
    if (!laid) continue;
    node.position = { ...laid.position };
    /*
     * Handles move with the layout, and every node moves together. A top-to-
     * bottom arrangement whose nodes still join left-to-right sends each edge
     * out of one card's flank and around to the next card's underside, which
     * is the detour no ranker can lay out its way around.
     */
    node.sourcePosition = laid.sourcePosition;
    node.targetPosition = laid.targetPosition;
  }

  /*
   * Keep the lanes dagre reserved for the edges that skip a rank. Without them
   * such an edge takes the short way to its target and crosses whatever cards
   * stand in between; see QueryGroupCanvasEdge.
   */
  const routeById = new Map(
    routedEdges.map((edge) => [edge.id, (edge.data as { layoutPoints?: LayoutPoint[] } | undefined)?.layoutPoints ?? null]),
  );
  for (const edge of edges.value) {
    edge.data = { ...(edge.data ?? {}), layoutPoints: routeById.get(edge.id) ?? null };
  }

  nextTick(() => {
    // Handles that moved to another side are measured at their old one until
    // the node is re-read, and an edge drawn to a stale handle floats free.
    vueFlowRef.value?.updateNodeInternals(nodes.value.map((node) => node.id));
    // Arranging a graph that no longer fits the viewport is only half the job.
    // The zoom stays where node text is readable: a long chain scrolls rather
    // than shrinking to 6px text, and two lone nodes do not fill the screen.
    vueFlowRef.value?.fitView({ padding: 0.2, minZoom: 0.65, maxZoom: 1 });
    clearToolbar();
  });
  if (!options.quiet) toast.success(`Canvas arranged - ${preset.label.toLowerCase()}`);
};

/**
 * The add-node toolbar floats over the canvas's top-left corner, and a fitted
 * graph in a narrow column starts right under it. Pan right until the leftmost
 * node clears it, when the graph still fits beside it.
 */
const addNodeToolbarRef = ref<HTMLElement | null>(null);
const clearToolbar = () => {
  const flow = vueFlowRef.value;
  const toolbar = addNodeToolbarRef.value;
  const surface = canvasContainerRef.value;
  const viewport = flow?.getViewport?.();
  if (!flow?.setViewport || !toolbar || !surface || !viewport) return;
  const surfaceBox = surface.getBoundingClientRect();
  const clearOf = toolbar.getBoundingClientRect().right - surfaceBox.left + 16;
  if (nodes.value.length === 0) return;
  // From the viewport rather than the DOM, which has not repainted yet.
  let left = Infinity;
  let right = -Infinity;
  for (const node of nodes.value as CanvasBox[]) {
    const x = node.position.x * viewport.zoom + viewport.x;
    left = Math.min(left, x);
    right = Math.max(right, x + (node.dimensions?.width ?? 0) * viewport.zoom);
  }
  const shift = clearOf - left;
  if (shift <= 0 || right + shift > surfaceBox.width) return;
  flow.setViewport({ ...viewport, x: viewport.x + shift });
};

/**
 * A dragged node invalidates the routes dagre computed around where it used to
 * be, so the edges go back to routing themselves until the next tidy up.
 */
const dropStaleEdgeRoutes = () => {
  for (const edge of edges.value) {
    if ((edge.data as { layoutPoints?: unknown } | undefined)?.layoutPoints) {
      edge.data = { ...(edge.data ?? {}), layoutPoints: null };
    }
  }
};
const updateEdgeSourceOutput = graph.updateEdgeSourceOutput;
const updateEdgeTargetInput = graph.updateEdgeTargetInput;

const syncIoDraftEntity = (entityId: string) => {
  const entity = currentGraphState.value.ioEntities[entityId];
  if (!entity) {
    return;
  }
  const trimmedName = typeof entity.name === 'string' ? entity.name.trim() : '';
  const normalizedName = trimmedName.length > 0 ? trimmedName : null;
  const normalizedDescription =
    typeof entity.description === 'string' && entity.description.trim().length > 0
      ? entity.description.trim()
      : null;

  switch (entity.kind) {
    case 'QueryInputTuple': {
      const existing = ioDraftStore.inputTuples.value.get(entityId);
      if (existing) {
        ioDraftStore.inputTuples.value.set(entityId, { ...existing, name: normalizedName });
      }
      break;
    }
    case 'QueryOutputTuple': {
      const existing = ioDraftStore.outputTuples.value.get(entityId);
      if (existing) {
        ioDraftStore.outputTuples.value.set(entityId, {
          ...existing,
          name: normalizedName ?? existing.name ?? entityId,
        });
      }
      break;
    }
    case 'TriplesQuadsIO': {
      const existing = ioDraftStore.rdfOutputs.value.get(entityId);
      if (existing) {
        ioDraftStore.rdfOutputs.value.set(entityId, {
          ...existing,
          name: normalizedName,
          description: normalizedDescription,
        });
      }
      break;
    }
    case 'BooleanIO': {
      const existing = ioDraftStore.booleanOutputs.value.get(entityId);
      if (existing) {
        ioDraftStore.booleanOutputs.value.set(entityId, {
          ...existing,
          name: normalizedName,
          description: normalizedDescription,
        });
      }
      break;
    }
    case 'QueryIdInput': {
      const existing = ioDraftStore.queryIdInputs.value.get(entityId);
      if (existing) {
        ioDraftStore.queryIdInputs.value.set(entityId, {
          ...existing,
          name: normalizedName,
          description: normalizedDescription,
        });
      }
      break;
    }
    default:
      break;
  }
};

const updateIoEntityState = (
  entityId: string,
  updater: (entity: IoEntityRecord) => IoEntityRecord,
) => {
  const existing = currentGraphState.value.ioEntities[entityId];
  if (!existing) {
    return;
  }
  currentGraphState.value = {
    ...currentGraphState.value,
    ioEntities: {
      ...currentGraphState.value.ioEntities,
      [entityId]: updater(existing),
    },
  };
  syncIoDraftEntity(entityId);
};

const updateIoEntityName = (entityId: string, name: string) => {
  updateIoEntityState(entityId, (entity) => ({
    ...entity,
    name: name.trim(),
  }));
};

const updateIoEntityDescription = (entityId: string, description: string | null) => {
  const normalized = description && description.trim().length > 0 ? description.trim() : null;
  updateIoEntityState(entityId, (entity) => ({
    ...entity,
    description: normalized ?? null,
  }));
};

/** The node kinds that name a query version, and so can be assigned one. */
const QUERY_ASSIGNABLE_KINDS = new Set(['query', 'dynamic', 'patch']);

/**
 * The library's queries, for the inspector's query dropdown.
 *
 * Loaded against the group's library, falling back to the one the user is
 * working in — a scratch group has no library of its own yet, and asking for
 * the queries of library `''` is how the chooser used to come up empty on a
 * group that had not been saved.
 */
const queryAssignmentOptions = useQueryAssignmentOptions(
  computed(() => queryGroupLibraryId.value || activeLibraryId.value || ''),
  queriesStore,
);

// Loaded when there is something to assign to, rather than on every group open.
watch(
  [selectedCanvasDetail, () => queryGroupLibraryId.value || activeLibraryId.value],
  ([detail]) => {
    if (!detail || detail.type !== 'node') return;
    if (!QUERY_ASSIGNABLE_KINDS.has(detail.node.kind)) return;
    void queryAssignmentOptions.ensureLoaded();
  },
  { immediate: true },
);

/**
 * Assign a query version to a node, from the inspector's dropdown.
 *
 * The dropdown offers what the catalogue holds, so the name and version number
 * the assignment needs are read from there rather than asked for again.
 */
const handleAssignQuery = async (payload: { nodeId: string; queryId: string; queryVersionId: string }) => {
  const option = queryAssignmentOptions.options.value.find((entry) => entry.id === payload.queryId);
  const version = option?.versions.find((entry) => entry.id === payload.queryVersionId);
  if (!option || !version) {
    toast.error('That query version is no longer available');
    return;
  }
  graph.selectNode(payload.nodeId);
  await execution.assignQueryToNode(payload.nodeId, {
    queryId: option.id,
    queryVersionId: version.id,
    queryVersionNumber: version.version,
    queryName: option.name,
  });
};

const executeQueryGroup = execution.executeQueryGroup;

/**
 * True when Run sends the canvas rather than a saved version: a group with no
 * version yet, a scratch group, or a saved one with edits not yet saved.
 */
const runsDraft = computed(() => isNewQueryGroup.value || isScratch.value || hasUnsavedEdits.value);

/**
 * The canvas as a version body, for a draft run. Null when a node cannot be
 * written yet; that node is selected so the author lands on the field.
 */
function draftRunBody(): Record<string, unknown> | null {
  try {
    const payload = io.buildVersionCreatePayload({ versionComment: null }) as Record<string, unknown>;
    const { queryGroupVersion, ...children } = payload as { queryGroupVersion?: Record<string, unknown> };
    return { ...children, ...(queryGroupVersion ?? {}) };
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Unable to serialize the canvas');
    if (error instanceof CanvasNodeError) {
      activeResultsTab.value = 'editor';
      graph.selectNode(error.nodeId);
    }
    return null;
  }
}

/*
 * Run, and when `/validate` stops the run, take the author to the first
 * problem. The toast alone said "validation failed" and went, and the only
 * other sign was a tint on an edge.
 *
 * Run always runs what is on the canvas. With no saved version, or with edits
 * since the last save, the canvas goes up as a draft: the server runs it once
 * and keeps nothing, so the version list does not change.
 */
async function runGroup() {
  if (runsDraft.value) {
    const blocking = liveIssues.value.filter((issue) => issue.level === 'error');
    if (blocking.length > 0) {
      toast.error(`This group cannot run yet: ${blocking[0]!.message}`
        + (blocking.length > 1 ? ` (and ${blocking.length - 1} more)` : ''));
      focusValidationIssue(blocking[0]!);
      return;
    }
    const body = draftRunBody();
    if (!body) return;
    const targetId = queryGroupId.value || owningLibraryId.value;
    if (!targetId) {
      toast.error('Select a library before running');
      return;
    }
    await executeQueryGroup({ draft: { body, targetId } });
    return;
  }
  await executeQueryGroup();
  if (!execution.executionError.value) return;
  const first = allValidationIssues.value.find((issue) => issue.level === 'error');
  if (first && validationIssues.value.some((issue) => issue.level === 'error')) focusValidationIssue(first);
}

/*
 * The group's commands, on the same footing as the query's: registered while
 * this work area is mounted, gone when it is not. A new or scratch group runs
 * its canvas as a draft, so Run is there whenever nothing is already running.
 */
useCommand([
  {
    id: 'queryGroup.run',
    title: 'Run the query group',
    group: 'Run',
    keys: 'Mod+Enter',
    keywords: 'execute pipeline',
    when: () => !isExecuting.value,
    run: runGroup,
  },
  {
    id: 'queryGroup.save',
    title: 'Save the query group',
    group: 'Query group',
    keys: 'Mod+s',
    keywords: 'version commit',
    when: () => canSave.value && !isSavingVersion.value,
    run: () => (needsName.value ? promptForNameInDetails() : save()),
  },
]);

/*
 * The group's page tools, for an agent in this browser (WebMCP). Each one
 * calls the handler the canvas controls call, so an agent's edit is drawn,
 * recorded for undo and kept as a draft like a mouse edit. See
 * docs/design/webmcp.md.
 */
const nodeSelector = (id: unknown) => `.vue-flow__node[data-id="${String(id)}"]`;
const edgeSelector = (id: unknown) => `.vue-flow__edge[data-id="${String(id)}"]`;
const CANVAS_SELECTOR = '.vue-flow';

function graphForAgent() {
  const state = currentGraphState.value;
  return {
    nodes: state.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      label: node.label || null,
      queryId: node.queryEntityId ?? null,
      queryVersionId: node.queryVersionId ?? null,
      ruleSetVersionId: node.ruleSetVersionId ?? null,
      backendId: node.backendId ?? null,
      inputs: node.inputs.map((port) => ({ id: port.id, label: port.label, type: port.entityType })),
      outputs: node.outputs.map((port) => ({ id: port.id, label: port.label, type: port.entityType })),
    })),
    edges: state.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      flowType: edge.flowType,
      sourceOutputId: edge.sourceOutputId ?? null,
      targetInputId: edge.targetInputId ?? null,
      variableMappings: edge.variableMappings ?? null,
    })),
    issues: allValidationIssues.value.map((issue) => ({ level: issue.level, message: issue.message, at: issue.entityId ?? null })),
  };
}

function requireNode(id: unknown) {
  const node = currentGraphState.value.nodes.find((entry) => entry.id === id);
  if (!node) throw new PageToolError('No node has that id; call group.getGraph');
  return node;
}

/** Run a canvas action and return the ids of the nodes it added. */
function addedNodeIds(action: () => void): string[] {
  const before = new Set(currentGraphState.value.nodes.map((node) => node.id));
  action();
  return currentGraphState.value.nodes.map((node) => node.id).filter((id) => !before.has(id));
}

const FLOW_TYPES = EDGE_FLOW_TYPES;

const groupTools: PageTool[] = [
  ...editorTools({
    area: 'group',
    noun: 'query group',
    language: 'canvas',
    details: {
      getName: () => queryGroupName.value,
      setName: (name) => { queryGroupName.value = name; },
      getDescription: () => queryGroupDescription.value ?? '',
      setDescription: (description) => { queryGroupDescription.value = description; },
    },
    run: {
      start: runGroup,
      result: () => summarizeResult({
        structured: execution.executionResultJson.value,
        rawContent: execution.executionResultRaw.value,
        contentType: execution.executionContentType.value,
      }),
      error: () => execution.executionError.value,
      disabledReason: () => (isExecuting.value ? 'A run is already in progress' : null),
    },
    save: {
      start: save,
      canSave: () => canSave.value,
      needsName: () => needsName.value,
    },
    discard: {
      start: discardEdits,
      hasDraft: () => !isScratch.value && hasUnsavedEdits.value,
    },
    targets: {
      run: '[data-testid="run-bar-run"]',
      save: '[data-testid="save"]',
      name: '[data-testid="details-name"]',
      discard: '[data-testid="discard-draft"]',
    },
  }),
  {
    name: 'group.getGraph',
    title: 'Read the canvas',
    description: 'List the nodes, their ports, the edges and the validation issues of the open query group.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: () => graphForAgent(),
  },
  {
    name: 'group.addNode',
    title: 'Add a node',
    description: 'Add an unconnected node to the canvas: a query node, or a rule set node. Returns its id. Use group.addStep to add a query node fed by an existing one.',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['query', 'ruleset'] } },
      required: ['kind'],
      additionalProperties: false,
    },
    target: () => CANVAS_SELECTOR,
    execute: (input) => {
      const ids = addedNodeIds(() => (input.kind === 'ruleset' ? addRulesetNode() : addQueryNode()));
      if (ids.length === 0) throw new PageToolError('The node could not be added');
      return { ok: true, nodeId: ids[0] };
    },
  },
  {
    name: 'group.addStep',
    title: 'Add a step',
    description: 'Add a query node fed by an existing node, with an edge between them. Returns the new node id and the edge flow type.',
    inputSchema: {
      type: 'object',
      properties: { fromNodeId: { type: 'string', minLength: 1 } },
      required: ['fromNodeId'],
      additionalProperties: false,
    },
    target: (input) => nodeSelector(input.fromNodeId),
    execute: (input) => {
      requireNode(input.fromNodeId);
      graph.selectNode(String(input.fromNodeId));
      if (addStepDisabledReason.value) throw new PageToolError(addStepDisabledReason.value);
      const ids = addedNodeIds(() => addStep());
      if (ids.length === 0) throw new PageToolError('The step could not be added');
      const edge = currentGraphState.value.edges.find((entry) => entry.target === ids[0]);
      return { ok: true, nodeId: ids[0], edgeId: edge?.id ?? null, flowType: edge?.flowType ?? null };
    },
  },
  {
    name: 'group.assignQuery',
    title: 'Assign a query',
    description: 'Point a query node at a saved query of this library, at one version. Without a version, the newest is used. Query ids come from library.search.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        queryId: { type: 'string', minLength: 1 },
        version: { type: 'integer', minimum: 1 },
      },
      required: ['nodeId', 'queryId'],
      additionalProperties: false,
    },
    target: (input) => nodeSelector(input.nodeId),
    execute: async (input) => {
      requireNode(input.nodeId);
      await queryAssignmentOptions.ensureLoaded();
      const option = queryAssignmentOptions.options.value.find((entry) => entry.id === input.queryId);
      if (!option) throw new PageToolError('No saved query in this library has that id, or it has no version');
      const version = typeof input.version === 'number'
        ? option.versions.find((entry) => entry.version === input.version)
        : [...option.versions].sort((a, b) => b.version - a.version)[0];
      if (!version) throw new PageToolError('The query has no version with that number');
      await handleAssignQuery({ nodeId: String(input.nodeId), queryId: option.id, queryVersionId: version.id });
      return { ok: true, version: version.version, node: graphForAgent().nodes.find((node) => node.id === input.nodeId) ?? null };
    },
  },
  {
    name: 'group.connect',
    title: 'Connect nodes',
    description: `Draw an edge from one node to another. Without flowType the canvas picks one. Flow types: ${FLOW_TYPES.join(', ')}. Returns the edge id and any warning about ports it could not choose.`,
    inputSchema: {
      type: 'object',
      properties: {
        sourceId: { type: 'string', minLength: 1 },
        targetId: { type: 'string', minLength: 1 },
        flowType: { type: 'string', enum: [...FLOW_TYPES] },
      },
      required: ['sourceId', 'targetId'],
      additionalProperties: false,
    },
    target: (input) => nodeSelector(input.targetId),
    execute: (input) => {
      const source = requireNode(input.sourceId);
      const target = requireNode(input.targetId);
      const flowType = (input.flowType as GraphEdgeState['flowType'] | undefined)
        ?? recommendFlowType(source, target).defaultFlowType;
      const edgeId = `urn:ui-temp:edge-${edgeIdCounter++}`;
      recordCanvasChange();
      const { applied, diagnostics } = graph.connectNodes({ edgeId, sourceId: source.id, targetId: target.id, flowType });
      if (!applied) throw new PageToolError(diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That connection is not allowed');
      recordCanvasChange();
      graph.selectEdge(edgeId);
      return {
        ok: true,
        edgeId,
        flowType,
        warnings: diagnostics.filter((entry) => entry.level === 'warning').map((entry) => entry.message),
      };
    },
  },
  {
    name: 'group.setEdge',
    title: 'Edit an edge',
    description: 'Change an edge: its flow type, or its variable mappings as a JSON array of {"source", "target"} variable names.',
    inputSchema: {
      type: 'object',
      properties: {
        edgeId: { type: 'string', minLength: 1 },
        flowType: { type: 'string', enum: [...FLOW_TYPES] },
        variableMappings: { type: 'string' },
      },
      required: ['edgeId'],
      additionalProperties: false,
    },
    target: (input) => edgeSelector(input.edgeId),
    execute: (input) => {
      const edgeId = String(input.edgeId);
      if (!currentGraphState.value.edges.some((edge) => edge.id === edgeId)) {
        throw new PageToolError('No edge has that id; call group.getGraph');
      }
      if (typeof input.flowType === 'string') {
        const { applied, diagnostics } = graph.updateEdgeFlowType(edgeId, input.flowType as GraphEdgeState['flowType']);
        if (!applied) throw new PageToolError(diagnostics.find((entry) => entry.level === 'error')?.message ?? 'That flow type is not allowed on this edge');
      }
      if (typeof input.variableMappings === 'string') {
        try {
          if (!Array.isArray(JSON.parse(input.variableMappings))) throw new Error('not an array');
        } catch {
          throw new PageToolError('variableMappings must be a JSON array of {"source", "target"} objects');
        }
        updateEdgeVariableMappings(edgeId, input.variableMappings);
      }
      return { ok: true, edge: graphForAgent().edges.find((edge) => edge.id === edgeId) ?? null };
    },
  },
  {
    name: 'group.setNode',
    title: 'Edit a node',
    description: 'Change a node: its label, or the backend it runs against. Backend ids come from backends.list.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        label: { type: 'string' },
        backendId: { type: 'string', minLength: 1 },
      },
      required: ['nodeId'],
      additionalProperties: false,
    },
    target: (input) => nodeSelector(input.nodeId),
    execute: (input) => {
      const node = requireNode(input.nodeId);
      if (typeof input.label === 'string') updateNodeLabel(node.id, input.label);
      if (typeof input.backendId === 'string') updateNodeBackend(node.id, input.backendId);
      return { ok: true, node: graphForAgent().nodes.find((entry) => entry.id === node.id) ?? null };
    },
  },
  {
    name: 'group.remove',
    title: 'Delete from canvas',
    description: 'Delete a node, with its edges, or one edge. The person can undo it from the toast.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        edgeId: { type: 'string', minLength: 1 },
      },
      additionalProperties: false,
    },
    annotations: { consequentialHint: true },
    target: (input) => (typeof input.nodeId === 'string' ? nodeSelector(input.nodeId) : edgeSelector(input.edgeId)),
    execute: (input) => {
      if (typeof input.nodeId === 'string') {
        const node = requireNode(input.nodeId);
        if (node.kind === 'start' || node.kind === 'end') throw new PageToolError('The start and end nodes cannot be deleted');
        handleDeleteNode(node.id);
      } else if (typeof input.edgeId === 'string') {
        if (!currentGraphState.value.edges.some((edge) => edge.id === input.edgeId)) {
          throw new PageToolError('No edge has that id; call group.getGraph');
        }
        handleDeleteEdge(input.edgeId);
      } else {
        throw new PageToolError('Give a nodeId or an edgeId');
      }
      return { ok: true };
    },
  },
  {
    name: 'group.applyTemplate',
    title: 'Start from a template',
    description: `Draw a starting shape on the canvas, with its edges: ${CANVAS_TEMPLATES.map((template) => `${template.id} (${template.label})`).join(', ')}. Returns the new node ids, in the order of the template steps.`,
    inputSchema: {
      type: 'object',
      properties: { templateId: { type: 'string', enum: CANVAS_TEMPLATES.map((template) => template.id) } },
      required: ['templateId'],
      additionalProperties: false,
    },
    target: () => CANVAS_SELECTOR,
    execute: (input) => {
      const template = CANVAS_TEMPLATES.find((entry) => entry.id === input.templateId)!;
      const ids = addedNodeIds(() => startFromTemplate(template));
      if (ids.length === 0) throw new PageToolError('The template could not be applied');
      return { ok: true, nodeIds: ids };
    },
  },
];
usePageTools(groupTools);

useScreenReport(() => ({
  kind: 'queryGroup',
  id: isScratch.value ? (props.scratchId ?? null) : (queryGroupId.value || null),
  name: queryGroupName.value,
  description: queryGroupDescription.value || null,
  state: isScratch.value ? 'scratch' : (hasUnsavedEdits.value ? 'draft' : 'saved'),
  nodeCount: currentGraphState.value.nodes.length,
  edgeCount: currentGraphState.value.edges.length,
  issueCount: allValidationIssues.value.length,
  canSave: canSave.value,
  running: isExecuting.value,
  lastError: execution.executionError.value,
}));

const handleRequestRuleSetAssignment = (nodeId: string) => {
  graph.selectNode(nodeId);
  const node = currentGraphState.value.nodes.find(entry => entry.id === nodeId);
  if (!node || node.kind !== 'ruleset') {
    console.error('[QueryGroupWorkArea] Invalid node for ruleset assignment', { node, nodeKind: node?.kind });
    toast.error('Select a ruleset node to assign a ruleset');
    return;
  }
  selectedNodeForRuleSet.value = node;
  showRuleSetSelectorDialog.value = true;
};

/**
 * Add a data graph input to the start node.
 *
 * A group's start node declares two independent kinds of external input: input
 * tuples, edited above as the group's signature, and data graphs — RDF the
 * caller hands in for the group to work over. They are separate slots rather
 * than alternatives, so a group may declare both and a run fills each from its
 * own source: `arguments` for the tuples, `dataGraphs` for the graphs.
 *
 * The port is a `TriplesQuadsIO` owned by the group, like a ruleset node's RDF
 * ports, so no query version can take it away.
 */
const addStartDataGraphInput = (nodeId: string) => {
  const node = currentGraphState.value.nodes.find(entry => entry.id === nodeId);
  if (!node || node.kind !== 'start') {
    toast.error('Data graph inputs belong to the start node');
    return;
  }

  const existingCount = node.outputs.filter(port => port.entityType === 'TriplesQuadsIO').length;
  const portId = mintTempId('start-data-graph');
  const label = existingCount === 0 ? 'data graph' : `data graph ${existingCount + 1}`;
  const description = 'Data graph supplied to the group at run time';

  currentGraphState.value = {
    ...currentGraphState.value,
    ioEntities: {
      ...currentGraphState.value.ioEntities,
      [portId]: {
        id: portId,
        kind: 'TriplesQuadsIO',
        name: label,
        description,
        memberEntries: null,
        arity: null,
        origin: 'query-group',
      },
    },
  };

  graph.updateGraphNodeState(nodeId, (current) => ({
    ...current,
    outputs: [
      ...current.outputs,
      {
        id: portId,
        label,
        entityType: 'TriplesQuadsIO',
        direction: 'output',
        origin: 'query-group',
        resolved: true,
      },
    ],
  }));

  registerRdfIoEntity({
    id: portId,
    name: label,
    description,
    ioType: 'input',
  });

  graph.selectIoEntity(portId, nodeId);
  toast.success('Data graph input added');
};

/**
 * Remove a data graph input from the start node, and the edges that fed on it.
 *
 * An edge left pointing at a port that no longer exists is refused at save with
 * a message about an undeclared port, which reads as a bug rather than as the
 * consequence of the deletion the author just asked for.
 */
const removeStartDataGraphInput = ({ nodeId, portId }: { nodeId: string; portId: string }) => {
  const node = currentGraphState.value.nodes.find(entry => entry.id === nodeId);
  if (!node || node.kind !== 'start') {
    return;
  }

  graph.updateGraphNodeState(nodeId, (current) => ({
    ...current,
    outputs: current.outputs.filter(port => port.id !== portId),
  }));

  graph.updateGraphEdges((edges) => edges.filter(edge => edge.sourceOutputId !== portId));

  const remainingIoEntities = { ...currentGraphState.value.ioEntities };
  delete remainingIoEntities[portId];
  currentGraphState.value = { ...currentGraphState.value, ioEntities: remainingIoEntities };

  unregisterIoEntity(portId);
  toast.success('Data graph input removed');
};

const addQueryIdInputToNode = (nodeId: string) => {
  const node = currentGraphState.value.nodes.find(entry => entry.id === nodeId);
  if (!node || node.kind !== 'dynamic') {
    toast.error('Query ID inputs are only available on Dynamic Query nodes');
    return;
  }

  const existing = node.inputs.find(port => port.entityType === 'QueryIdInput');
  if (existing) {
    graph.selectIoEntity(existing.id, nodeId);
    toast.info('Dynamic query already has a Query ID input');
    return;
  }

  const inputId = mintTempId('query-id-input');
  /*
   * Named after the node, which for an unnamed one is the short "Dynamic Query"
   * rather than `canvasNodeLabel`'s "Dynamic Query Node": this is a compound
   * name, and the card's own title inside one says "Node" about a port. An
   * author's name flows through, which is the whole reason to read the field.
   */
  const label = `${authoredNodeLabel(node) ?? 'Dynamic Query'} query id`;
  const description = 'Dynamic query selection input';

  currentGraphState.value = {
    ...currentGraphState.value,
    ioEntities: {
      ...currentGraphState.value.ioEntities,
      [inputId]: {
        id: inputId,
        kind: 'QueryIdInput',
        name: label,
        description,
        memberEntries: null,
        arity: null,
        // Authored on the node by the group, so switching the node's query
        // version must not take it away with the version's own ports.
        origin: 'query-group',
      },
    },
  };

  graph.updateGraphNodeState(nodeId, (current) => ({
    ...current,
    inputs: [
      ...current.inputs,
      {
        id: inputId,
        label,
        entityType: 'QueryIdInput',
        direction: 'input',
        origin: 'query-group',
        resolved: true,
      },
    ],
  }));

  registerQueryIdInput({
    id: inputId,
    name: label,
    description,
  });

  graph.selectIoEntity(inputId, nodeId);
  toast.success('Query ID input added');
};

/**
 * Put the ruleset selector away.
 *
 * There are four ways out of this dialog and they used to do three different
 * things. Cancel and a completed assignment cleared both refs; the two
 * refusals in `handleRuleSetSelected` returned without touching either, so a
 * refusal left the dialog open over the node it had just failed to find, with
 * nothing to do but pick the same rule set and be refused again; and dismissal
 * — Escape or the overlay — reached `update:open` only, which the dialog emits
 * without `cancel`, so it lowered the dialog and left `selectedNodeForRuleSet`
 * pointing at the node.
 *
 * One function for all four, so the shape of the flow cannot drift again:
 * the dialog is down and nothing is selected, whichever way it ended.
 */
const closeRuleSetSelector = () => {
  showRuleSetSelectorDialog.value = false;
  selectedNodeForRuleSet.value = null;
};

const handleRuleSetSelectorCancel = () => {
  closeRuleSetSelector();
};

/** The dialog reports its own dismissal, and only ever with `false`. */
const handleRuleSetSelectorOpenChange = (open: boolean) => {
  if (!open) {
    closeRuleSetSelector();
  }
};

const handleRuleSetSelected = (payload: {
  ruleSetId: string;
  ruleSetVersionId: string;
  ruleSetVersionNumber: number;
  ruleSetName: string;
}) => {
  if (!selectedNodeForRuleSet.value) {
    console.error('[QueryGroupWorkArea] No selected node for ruleset assignment');
    toast.error('Unable to update ruleset node');
    closeRuleSetSelector();
    return;
  }
  const nodeId = selectedNodeForRuleSet.value.id;
  const nodeState = currentGraphState.value.nodes.find(node => node.id === nodeId);
  if (!nodeState) {
    console.error('[QueryGroupWorkArea] Node state not found for ruleset assignment', { nodeId });
    toast.error('Unable to update ruleset node');
    closeRuleSetSelector();
    return;
  }

  const inputPortId =
    nodeState.inputs.find(port => port.entityType === 'TriplesQuadsIO')?.id ?? mintTempId('triples-io');
  const outputPortId =
    nodeState.outputs.find(port => port.entityType === 'TriplesQuadsIO')?.id ?? mintTempId('triples-io');
  const inputLabel = `${payload.ruleSetName} input`;
  const outputLabel = `${payload.ruleSetName} output`;

  const updatedIoEntities = { ...currentGraphState.value.ioEntities };
  // A ruleset node's RDF ports are declared by the group, not by a query
  // version, so they are owned here and outlive any node's dependency changes.
  updatedIoEntities[inputPortId] = {
    id: inputPortId,
    kind: 'TriplesQuadsIO',
    name: inputLabel,
    description: 'Initial ruleset data graph',
    memberEntries: null,
    arity: null,
    origin: 'query-group',
  };
  updatedIoEntities[outputPortId] = {
    id: outputPortId,
    kind: 'TriplesQuadsIO',
    name: outputLabel,
    description: 'Ruleset inference output',
    memberEntries: null,
    arity: null,
    origin: 'query-group',
  };

  currentGraphState.value = {
    ...currentGraphState.value,
    iriMap: {
      ...currentGraphState.value.iriMap,
      [payload.ruleSetVersionId]: payload.ruleSetName,
    },
    ioEntities: updatedIoEntities,
  };

  graph.updateGraphNodeState(nodeId, (node) => ({
    ...node,
    label: payload.ruleSetName,
    ruleSetId: payload.ruleSetId,
    ruleSetVersionId: payload.ruleSetVersionId,
    inputs: [
      {
        id: inputPortId,
        label: inputLabel,
        entityType: 'TriplesQuadsIO',
        direction: 'input',
        origin: 'query-group',
        resolved: true,
      },
    ],
    outputs: [
      {
        id: outputPortId,
        label: outputLabel,
        entityType: 'TriplesQuadsIO',
        direction: 'output',
        origin: 'query-group',
        resolved: true,
      },
    ],
  }));

  registerRdfIoEntity({
    id: inputPortId,
    name: inputLabel,
    description: 'Initial ruleset data graph',
    ioType: 'input',
  });
  registerRdfIoEntity({
    id: outputPortId,
    name: outputLabel,
    description: 'Ruleset inference output',
    ioType: 'output',
  });

  // Auto-populate any existing edges connected to this ruleset node
  // This ensures RDF_GRAPH edges get proper sourceOutputId and targetInputId
  const connectedEdges = currentGraphState.value.edges.filter(
    (edge) => edge.source === nodeId || edge.target === nodeId
  );

  if (connectedEdges.length > 0) {
    graph.updateGraphEdges((edges) => {
      return edges.map((edge) => {
        // Only process edges connected to this node
        if (edge.source !== nodeId && edge.target !== nodeId) {
          return edge;
        }

        // Find the source and target nodes
        const sourceNode = currentGraphState.value.nodes.find((n) => n.id === edge.source);
        const targetNode = currentGraphState.value.nodes.find((n) => n.id === edge.target);

        if (!sourceNode || !targetNode) {
          return edge;
        }

        // Auto-populate I/O IDs using the same logic as CONSTRUCT queries
        let sourceOutputId = edge.sourceOutputId;
        let targetInputId = edge.targetInputId;

        // Skip if already populated
        if (sourceOutputId && targetInputId) {
          return edge;
        }

        // For RDF_GRAPH flow type
        if (edge.flowType === 'RDF_GRAPH') {
          // Find TriplesQuadsIO output from source node
          const rdfOutput = sourceNode.outputs.find(port => port.entityType === 'TriplesQuadsIO');
          if (rdfOutput) {
            sourceOutputId = rdfOutput.id;
            // For EndNode, use pass-through semantics (targetInputId = sourceOutputId)
            if (targetNode.kind === 'end') {
              targetInputId = rdfOutput.id;
            } else {
              // For regular query nodes, find TriplesQuadsIO input
              const rdfInput = targetNode.inputs.find(port => port.entityType === 'TriplesQuadsIO');
              if (rdfInput) {
                targetInputId = rdfInput.id;
              }
            }
          }
        }

        // Only update if something changed
        if (sourceOutputId !== edge.sourceOutputId || targetInputId !== edge.targetInputId) {
          return {
            ...edge,
            sourceOutputId,
            targetInputId,
          };
        }

        return edge;
      });
    });
  }

  toast.success('Ruleset assigned to node');
  closeRuleSetSelector();
};

const lastLoadedParams = ref<{ groupId: string | null; versionNumber: number | null }>({
  groupId: null,
  versionNumber: null,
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
    lastCreationToken.value = request.id;
    beginCreate(request);
  },
);

watch(
  () => [props.queryGroupId ?? null, props.versionNumber ?? null] as const,
  async ([groupId, versionNumber]) => {
    if (!groupId) {
      recordPane.cancel();
      return;
    }
    const normalizedVersion = versionNumber ?? null;
    // Skip if already loading this combination or if currently saving/loading
    if (
      (lastLoadedParams.value.groupId === groupId &&
        lastLoadedParams.value.versionNumber === normalizedVersion) ||
      isLoading.value ||
      isSaving.value
    ) {
      // The group on screen, or the load in flight, already answers for it.
      void recordPane.track(groupId, Promise.resolve());
      return;
    }
    // Update tracking FIRST to prevent re-entry
    lastLoadedParams.value = { groupId, versionNumber: normalizedVersion };

    // Use try-finally to ensure we don't get stuck if load fails
    try {
      await recordPane.track(groupId, loadFromRoute({ queryGroupId: groupId, versionNumber: normalizedVersion }));
    } catch (error) {
      console.error('[QueryGroupWorkArea] Failed to load from route:', error);
      // Don't reset lastLoadedParams here to prevent retry loops
    }
  },
  { immediate: true },
);

/**
 * Tell the route which version is on screen — under the same convention the
 * query editor uses.
 *
 * `?version=` means "I deliberately went back to an older version". Showing
 * the current one carries no parameter, so a link copied from the address bar
 * follows the group rather than pinning the reader to whatever was current
 * when it was taken. This used to emit the number unconditionally, which meant
 * saving v3 left `?version=3` behind and every bookmark silently pinned
 * itself.
 */
watch(versions.selectedVersionId, (newVersionId, oldVersionId) => {
  // Skip emit if this is the first load or during programmatic route loading
  if (newVersionId === oldVersionId) {
    return;
  }

  const selectedNumber = newVersionId
    ? versionMetadata.value[newVersionId]?.versionNumber ?? null
    : null;
  const currentId = versions.currentVersionId.value;
  const currentNumber = currentId
    ? versionMetadata.value[currentId]?.versionNumber ?? null
    : null;

  const routeVersion = routeVersionForSelection(selectedNumber, currentNumber);

  // Only emit if it differs from what the route already carries, so a
  // programmatic reload does not churn the URL.
  if (routeVersion !== props.versionNumber) {
    emit('update:versionNumber', routeVersion);
  }
});

watch(
  () => queriesStore.queries.value,
  () => {
    syncQueryNamesToGraph();
  },
  { deep: true },
);

onMounted(async () => {
  await Promise.all([
    backendsStore.loadBackends(),
    queriesStore.loadQueries(),
    librariesStore.loadLibraries(),
  ]);

  syncQueryNamesToGraph();

  // Add keyboard event listener for delete functionality
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  // Clean up keyboard event listener
  window.removeEventListener('keydown', handleKeyDown);
});
</script>


<style scoped>

/*
 * The Vue Flow stylesheets, the split, the graph box and its controls are
 * `CanvasShell`/`CanvasSurface`'s. What is left here is the query group's own
 * canvas: its node and edge theming, the palette that floats over the surface,
 * and the inspector's tab shells.
 */

/* Right Panel */
.right-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  overflow: hidden;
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

.node-context-menu {
  position: absolute;
  z-index: 10;
  display: flex;
  flex-direction: column;
  min-width: 140px;
  padding: var(--space-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  box-shadow: 0 4px 12px rgb(0 0 0 / 15%);
}

.node-context-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: var(--space-3) var(--space-4);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink);
  font-size: var(--text-body);
  text-align: left;
  cursor: pointer;
}

.node-context-item:hover {
  background: var(--action-hover);
}

.node-context-item-danger {
  color: var(--danger);
}

.node-context-item-danger:hover {
  background: var(--danger-surface);
}

.vue-flow-container {
  flex: 1;
  height: 100%;
  width: 100%;
}

/* Add Node Toolbar */
.add-node-toolbar {
  position: absolute;
  top: 12px;
  left: 12px;
  display: flex;
  flex-direction: column; /* Change to column */
  gap: 8px;
  z-index: 10;
  background: var(--surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
  padding: var(--space-3);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.btn-add-node {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-3) var(--space-5);
  font-size: var(--text-body);
  font-weight: 500;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  border: 1px solid var(--action);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--action);
  cursor: pointer;
  transition: all 0.2s;
  justify-content: center;
}

.btn-add-node:hover {
  background: var(--action);
  color: var(--action-fg);
}

/*
 * A disabled add button reads as an enabled one without this, which "Add step"
 * makes visible: it is off whenever nothing is selected, which is most of the
 * time. "Tidy up" has been disabled on an empty canvas and indistinguishable
 * from live since it was written.
 */
.btn-add-node:disabled {
  border-color: var(--border-default);
  color: var(--ink-disabled);
  cursor: not-allowed;
  opacity: 0.6;
}

.btn-add-node:disabled:hover {
  background: var(--surface);
  color: var(--ink-disabled);
}

.btn-add-node span {
  white-space: nowrap;
}

/* The chain shortcut above, the node palette below. */
.btn-add-step {
  font-weight: 600;
}

/*
 * Secondary to "Add your first query" beside it. Both do something on a blank
 * canvas, but only one of them is the answer when the author has no shape in
 * mind, and four buttons drawn alike make the empty state a menu rather than a
 * suggestion.
 */
.btn-template {
  border-color: var(--border-default);
  color: var(--ink-secondary);
  font-weight: var(--weight-normal);
}

.btn-template:hover {
  border-color: var(--action);
  background: var(--surface);
  color: var(--action);
}

.add-node-divider {
  height: 1px;
  margin: 0;
  background: var(--border-default);
}

.tidy-control {
  position: relative;
  display: flex;
  gap: 4px;
}

.btn-tidy {
  flex: 1;
}

.btn-tidy-caret {
  padding: var(--space-3);
}

.layout-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  min-width: 220px;
  padding: var(--space-2);
  background: var(--surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
  box-shadow: 0 6px 18px rgb(0 0 0 / 15%);
}

.layout-menu-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3) var(--space-4);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius);
  cursor: pointer;
}

.layout-menu-item:hover {
  background: var(--surface-subtle);
}

.layout-menu-item-active {
  background: var(--surface-subtle);
}

.layout-menu-label {
  font-size: var(--text-body);
  font-weight: 500;
  color: var(--ink);
}

.layout-menu-hint {
  font-size: var(--text-body);
  color: var(--ink-muted);
}

/* Vue Flow Customization */
:deep(.vue-flow__node) {
  background: var(--surface);
  border: 2px solid var(--action);
  border-radius: var(--radius-lg);
  padding: var(--space-5) var(--space-6);
  font-size: var(--text-body-lg);
  font-weight: 500;
  color: var(--ink);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  min-width: 140px;
  text-align: center;
}

:deep(.vue-flow__node.selected) {
  border-color: var(--action-hover);
  box-shadow: 0 0 0 3px rgba(13, 110, 253, 0.2);
}

:deep(.vue-flow__node-input) {
  background: var(--success-surface);
  border-color: var(--success);
}

:deep(.vue-flow__node-output) {
  background: var(--danger-surface);
  border-color: var(--danger);
}

:deep(.vue-flow__edge-path) {
  stroke: var(--ink-muted);
  stroke-width: 2;
}

:deep(.vue-flow__edge.selected .vue-flow__edge-path) {
  stroke: var(--action);
  stroke-width: 3;
}

:deep(.vue-flow__edge.animated .vue-flow__edge-path) {
  stroke-dasharray: 5;
  animation: dashdraw 0.5s linear infinite;
}

/* Validation state on an edge. Listed after .selected so a selected invalid edge
   still reads as invalid. */
:deep(.vue-flow__edge.has-validation-warning .vue-flow__edge-path) {
  stroke: var(--warning);
  stroke-width: 3;
}

:deep(.vue-flow__edge.has-validation-error .vue-flow__edge-path) {
  stroke: var(--danger-border);
  stroke-width: 3;
}

@keyframes dashdraw {
  0% {
    stroke-dashoffset: 10;
  }
  100% {
    stroke-dashoffset: 0;
  }
}

:deep(.vue-flow__handle) {
  width: 10px;
  height: 10px;
  background: var(--action);
  border: 2px solid var(--surface);
}

/* The tab shells, matching QueryResultsPanel's. The tab itself never scrolls:
   the editor's own panel body does, and the results viewer manages its own. */
.tab-pane {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

/* Tests is the exception: a list of rows, as long as the suite is. */
.tab-pane.scrollable {
  padding: var(--space-5);
  overflow: auto;
}

.editor-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--surface);
}

.results-empty {
  padding: var(--space-6);
}

.issue-count {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-full, 999px);
  background: var(--surface-subtle);
  font: inherit;
  font-size: var(--text-micro);
  white-space: nowrap;
  cursor: pointer;
}

.issue-count.has-errors {
  border-color: var(--danger-border, var(--border-default));
  color: var(--danger-ink, inherit);
}

.issue-count.has-warnings {
  border-color: var(--warning-border);
  color: var(--warning-ink);
}

.result-source {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-default);
}

.result-source-label {
  font-size: var(--text-body);
  color: var(--color-ink-muted);
}

.result-source select {
  flex: 1;
  min-width: 0;
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  background: var(--surface-raised);
  color: inherit;
  font-size: var(--text-body);
}

.results-content {
  flex: 1;
  position: relative;
  /*
   * No padding: the viewer inside is a stack of full-width bands — action bar,
   * table, footer — and each one that needs an inset carries its own. Padding
   * here inset the bars too, which left the footer floating clear of the
   * panel's bottom and side edges while every other panel's footer met them.
   */
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.validation-issues-panel {
  border: 1px solid var(--action-border);
  border-radius: var(--radius-panel);
  background: var(--action-surface);
  padding: var(--space-5);
}

.validation-issues-title {
  margin: 0 0 var(--space-4) 0;
  font-size: var(--text-label);
  font-weight: var(--weight-semibold);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--action-ink);
}

.validation-issues-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.validation-issue {
  font-size: var(--text-body);
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  color: var(--ink-secondary);
}

.validation-issue.error {
  color: var(--danger-ink);
}

.validation-issue.warning {
  color: var(--warning-ink);
}

.validation-issue-link {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.validation-issue-link:hover span,
.validation-issue-link:focus-visible span {
  text-decoration: underline;
}

.validation-issue-code {
  font-family: var(--font-mono);
  font-size: var(--text-micro);
  opacity: 0.75;
}

.validation-issues-note {
  margin: var(--space-4) 0 0 0;
  font-size: var(--text-micro);
  color: var(--ink-secondary);
}

/* Dropdown menu item icons */
:deep(.lucide-icon) {
  flex-shrink: 0;
}
</style>
