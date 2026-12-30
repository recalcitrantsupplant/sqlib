<template>
  <div class="ruleset-work-area" ref="workAreaRef">
    <div
      class="left-panel"
      :class="{ resizing: isResizingVertical }"
      :style="{ width: rightPanelCollapsed ? 'calc(100% - 48px)' : leftPanelWidth + '%' }"
    >
      <!--
        The same shell as the query work area: a save bar over the body, a
        status strip under it, and everything derived from the body in tabs on
        the right. A rule set is one SRL document, so it gets the editor a
        document deserves rather than a stack of per-rule cards.
      -->
      <!--
        No ⋮ here. Everything it held is reachable without it: Code is a tab and
        was only ever a shortcut to one, Details is the sole editor of the name
        and description, and Delete now sits in Details next to the versions it
        destroys — where a query keeps it. Preview changes is the diff button,
        which is what it always was: this draft against the saved version.
      -->
      <SaveBar
        :title="ruleSetName"
        noun="rule set"
        :is-scratch="isScratch"
        :pin-id="ruleSetId"
        :current-version-number="currentVersionNumberForDisplay"
        :edit-count="editCount"
        :draft-not-kept="draftNotKept"
        :saving="isSaving"
        :can-save="canSave"
        :needs-name="needsName"
        :show-format="false"
        :show-more="false"
        :show-diff="false"
        @save="save"
        @needs-name="promptForNameInDetails"
        @discard="discardDraft"
      />

      <!--
        The run, as one sentence (design 3b). Inputs, not definition: the
        pickers and the Inputs tab are two views of one selection, and the
        document below is SRL and nothing else. There is no "against" clause: a
        rule set is always evaluated in an in-process store, so naming it would
        be stating the only possibility there is — which reads as a choice
        someone made for you rather than a fact.
      -->
      <ExpandRunStrip>
        <RunBar
          :running="isExecuting"
          :run-disabled="runDisabledReason !== null"
          :run-title="runDisabledReason ?? 'Run this rule set'"
          :inputs="runInputs"
          :format="{ value: inferenceFormat, options: INFERENCE_FORMATS, title: 'The format the inferred graph comes back in' }"
          :create-targets="['benchmark', 'test']"
          :create-disabled-reason="{ test: testDisabledReason, benchmark: benchmarkDisabledReason }"
          :creating="savingTest ? 'test' : savingBenchmark ? 'benchmark' : null"
          :create-titles="CREATE_TITLES"
          @run="() => run()"
          @pick="() => focusTab('inputs')"
          @update:format="(value) => (inferenceFormat = value)"
          @create="createFromRecipe"
        >
          <!--
            While the editor is popped out this row is the only one over the
            code, so the document's own controls come up into it — there is
            room, and a second row holding four buttons is a row spent on
            nothing. On the page they stay in the editor's header, beside the
            control that enlarges it.
          -->
          <template #trailing>
            <RuleSetDocumentActions
              v-if="editorExpanded"
              :code="srlDocument"
              :can-diff="!isScratch"
              :diff-title="diffButtonTitle"
              @format="formatDocument"
              @import="openImportDialog"
              @diff="openDiff"
              @update:code="applyEditedDocument"
            />
          </template>
        </RunBar>
      </ExpandRunStrip>

      <!--
        Same pop-out as the query editor, and for the same reason: a rule set
        is read top to bottom, and a stratified one is longer than the column
        it is written in. The run strip comes along, so a rule set can still
        be run from inside it.
      -->
      <ExpandableEditor
        id="rule-set-editor"
        title="Rule Set Editor"
        testid="rule-set-editor-expand"
        :layer-open="showDiffPane"
        @update:expanded="handleExpandedChange"
      >
        <template #layer>
          <SrlDiffPane
            :left-label="diffLeft.label"
            :right-label="diffRight.label"
            :left-text="diffLeft.text"
            :right-text="diffRight.text"
            :text-error="diffTextError"
            :result="previewResult"
            :error="previewError"
            @close="showDiffPane = false"
          />
        </template>

        <template #default="{ expanded: editorExpanded, toggle: expandEditor }">
          <SparqlEditorPanel
            editor-title="Rule Set Editor"
            expandable
            :expanded="editorExpanded"
            :placeholder="EDITOR_PLACEHOLDER"
            chrome="minimal"
            content-type="application/srl"
            validation-label="rule set"
            :sparql-code="srlDocument"
            :selected-version="selectedVersionId"
            :version-options="[]"
            :is-new-entity="false"
            :is-saving="false"
            :is-loading="ruleSetLoading"
            :editor-overlay-active="ruleSetLoading"
            editor-overlay-message="Loading rule set…"
            :extensions="extensions"
            :show-query-outputs="false"
            :prefix-source="prefixSource"
            :document-key="editorDocumentKey"
            @update:sparql-code="applyEditedDocument"
            @editor-ready="handleEditorReady"
            @request-expand="expandEditor"
          >
            <!--
              The document's own controls, in its header rather than in the
              save bar: they rewrite the text below them, while the save bar is
              about the rule set and its versions. Popped out, the same strip
              moves up into the run row — see `RuleSetDocumentActions`.
            -->
            <template #header-actions>
              <RuleSetDocumentActions
                :code="srlDocument"
                :can-diff="!isScratch"
                :diff-title="diffButtonTitle"
                @format="formatDocument"
                @import="openImportDialog"
                @diff="openDiff"
                @update:code="applyEditedDocument"
              />
            </template>

            <template #footer>
              <RuleSetEditorFooter
                :validation-state="validationState"
                :parse-error="parseError"
                :rule-count="analysis?.ruleCount ?? 0"
                :data-block-count="analysis?.dataBlockCount ?? 0"
                :counts-pending="!analysis && validationState !== 'error' && srlDocument.trim().length > 0"
                :strata-count="stratification?.strataCount ?? 0"
                :stratified="stratification?.stratified ?? true"
                @focus-stratification="focusTab('stratification')"
              />
            </template>
          </SparqlEditorPanel>
        </template>
      </ExpandableEditor>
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
      <RuleSetInspectorPanel
        ref="inspectorRef"
        v-model:active-tab="activeTab"
        v-model:collapsed="rightPanelCollapsed"
        v-model:selected-rule-id="selectedRuleId"
        v-model:tuple-source="tupleSource"
        v-model:tuple-set-version-id="tupleSetVersionId"
        v-model:inline-tuples="tupleSeeds"
        v-model:data-source="dataSource"
        :data-graph-version-id="dataGraphVersionId"
        @update:data-graph-version-id="pickDataGraph"
        v-model:data-graph-inline="dataGraphInline"
        v-model:data-graph-inline-format="dataGraphInlineFormat"
        :details="detailsProps"
        :blocks="blocks"
        :stratification="stratification"
        :document="srlDocument"
        :document-valid="validationState !== 'error'"
        :tuples-enabled="tuplesEnabled"
        :graph-nodes="graphNodes"
        :graph-edges="graphEdges"
        :graph-cycles="graphCycles"
        :analysed-at="analysedAt"
        :tuple-set-options="tupleSetOptions"
        :tuple-declarations="tupleDeclarations"
        :data-graph-options="dataGraphOptions"
        :data-graph-options-pending="dataGraphOptionsPending"
        :saved-tuple-preview="savedTuplePreview"
        :saved-data-preview="savedDataPreview"
        :saving-tuples="savingTupleSet"
        :saving-data="savingDataGraph"
        :saving-test="savingTest"
        :test-disabled-reason="testDisabledReason"
        :execution-result="executionResult"
        :executed-at="executionTimestamp"
        :executed-on="executionSource"
        :editor-extensions="readOnlyExtensions"
        :input-editor-extensions="inputExtensions"
        :tuple-editor-extensions="tupleExtensions"
        :rule-set-id="isScratch ? null : ruleSetIdValue"
        :code-variants="codeVariants"
        :code-default-variant-id="codeDefaultVariantId"
        :code-draft-note="codeDraftNote"
        :code-unavailable="codeUnavailable"
        :can-delete="!isScratch && !!ruleSetIdValue"
        :deleting="isDeleting"
        @update:details-name="(value) => (ruleSetName = value)"
        @update:details-description="(value) => (ruleSetDescription = value)"
        @delete="deleteRuleSet"
        @update:tuples-enabled="setTuplesEnabled"
        @select-version="showVersionBody"
        @annotate-version="annotateVersion"
        @select-draft="restoreDraftBody"
        @copy-id="copyRuleSetId"
        @go-to-line="goToLine"
        @open-test="(testId) => emit('open-test', testId)"
        @save-to-tuples="saveInlineTupleSet"
        @save-to-data="saveInlineDataGraph"
        @save-as-test="saveAsTest"
        @open-tuple-set="(id) => emit('open-entity', { type: 'tupleSet', id })"
        @open-data-graph="(id) => emit('open-entity', { type: 'dataGraph', id })"
        @open-in-query="(sparql) => emit('open-in-query', sparql)"
      />
    </div>

    <ImportSparqlDialog
      v-model:open="showImportDialog"
      :library-id="ruleSetLibraryId || activeLibraryId"
      :target-prologue="prologueLines().join('\n')"
      @append="appendImportedRule"
    />

  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, shallowRef, watch } from 'vue';
import { toast } from 'vue-sonner';
import { usePageTools, useScreenReport } from '../composables/usePageTools';
import { editorTools } from '../lib/webmcp/editorTools';
import { boundedText, summarizeRuleRun } from '../lib/webmcp/results';
import { formatCode, languageExtensionsFor } from '../lib/codeLanguage';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import SaveBar from './shared/SaveBar.vue';
import ImportSparqlDialog from './rules/ImportSparqlDialog.vue';
import SparqlEditorPanel from './shared/SparqlEditorPanel.vue';
import { prefixSourceToken } from '@/lib/prefixSources';
import ExpandableEditor from './shared/ExpandableEditor.vue';
import RuleSetDocumentActions from './rules/RuleSetDocumentActions.vue';
import ExpandRunStrip from './shared/ExpandRunStrip.vue';
import { useEditorExpand } from '../composables/useEditorExpand';
import { useEditorAsPrefixTarget } from '../composables/usePrefixTarget';
import RuleSetEditorFooter from './rules/RuleSetEditorFooter.vue';
import RuleSetInspectorPanel from './rules/RuleSetInspectorPanel.vue';
import RunBar from './shared/RunBar.vue';
import type { CreateTarget, RunBarPick } from '../lib/runBar';
import { NO_ARGUMENTS_IRI, emptySettings } from '../lib/benchmarkPlan';
import type { InputSource } from './rules/RuleSetInputsPanel.vue';
import type { StratificationPanelNode } from './rules/StratificationPanel.vue';
import SrlDiffPane from './rules/SrlDiffPane.vue';
import { planVersionDiff, type DiffPlan, type DiffPlanSide } from '../lib/versionDiff';
import type { DataGraphFormat, DataGraphOption, TupleSetOption } from '@/types/data-graphs';
import { useRuleSetsStore } from '../composables/useRuleSetsStore';
import { useBenchmarksStore } from '../composables/useBenchmarksStore';
import { useLibrariesStore } from '../composables/useLibrariesStore';
import {
  useApiClient,
  type RuleSetSrlPreview,
  type RuleSetVersion,
  type SrlStratificationCycle,
} from '../composables/useApiClient';
import { compactReason } from '../lib/srlDependencyDisplay';
import { useRuntimeConfig } from '#imports';
import type { CodeSnippetVariant } from '@/components/shared/CodeSnippetPanel.vue';
import { usePanelResize } from '../composables/usePanelResize';
import { usePrefixManager } from '../composables/usePrefixManager';
import { useActiveLibrary } from '../composables/useActiveLibrary';
import { useFeatureFlags } from '../composables/useFeatureFlags';
import { useScratchRecord } from '../composables/useScratchRecord';
import { loadLastRun, runCacheKey, saveLastRun } from '@/lib/lastRunCache';
import { getLastDataGraph, setLastDataGraph } from '@/lib/backendDefaults';
import { useRememberedTab } from '@/lib/inspectorTabs';
import { useEditorDocumentKey } from '../composables/useEditorDocumentKey';
import { useSrlAnalysis } from '../composables/useSrlAnalysis';
import { useCallableDrafts } from '../composables/useCallableDrafts';
import { useEntityDraft } from '../composables/useEntityDraft';
import { useBrowserDefaults } from '../composables/useBrowserDefaults';
import { useCommentKeymap } from '../composables/useCommentKeymap';
import { useEditorKeymaps } from '../composables/useEditorKeymaps';
import { useExecuteKeymap } from '../composables/useExecuteKeymap';
import { setStratumBands, stratumGutter, type StratumBand } from '../lib/srlStratumGutter';
import {
  TupleRowError,
  bindingsToTupleRows,
  readProloguePrefixes,
  tupleRowsToTable,
} from '../lib/srlTupleRows';
import { parseTupleDeclarations } from '../lib/tupleSetLabels';
import { rdfSyntaxHighlighting } from '../lib/codemirrorHighlight';
import type { Library, RuleSetUpdateInput } from '@sparql-query-lib/contracts';
import { NO_STAMPS, stampsOf, type EntityStamps } from '@/lib/entityStamps';
import { useRecordPane } from '@/composables/useRecordPane';

/** Tells the workspace when the open record has loaded, so it can lift its placeholder. */
const recordPane = useRecordPane();

// Bound rather than written inline: vue-tsc 3.3.12 misreads a literal `<…>` in
// a static attribute and loses the slot props that follow it.
const EDITOR_PLACEHOLDER =
  'PREFIX : <http://example/>\n\nDATA { :a :parent :b }\n\nRULE { ?s :q ?o } WHERE { ?s :p ?o }';

/*
 * One rules screen. A draft is not a different place, it is this screen with
 * nothing saved yet — the same arrangement Queries, Groups, Benchmarks and ETL
 * already use (nav doc §1). `scratchId` is set for a draft and `ruleSetId` for
 * a saved rule set; never both.
 */
const props = defineProps<{
  ruleSetId: string | null;
  /** The scratch record being edited, or null when showing a saved rule set. */
  scratchId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'ruleset-deleted'): void;
  (e: 'ruleset-load-failed'): void;
  (e: 'scratch-saved', payload: { id: string; name: string; libraryId: string }): void;
  /** A test in the Tests tab was opened; the page routes to the Tests section. */
  (e: 'open-test', testId: string): void;
  /**
   * "Open in Tuples" / "Open in Data". The inputs are their own entities in
   * their own rail sections, so pointing at one is navigation, not a dialog.
   */
  (e: 'open-entity', payload: { type: 'tupleSet' | 'dataGraph'; id: string }): void;
  /** A benchmark made from the run sentence; the page routes to Benchmarks. */
  (e: 'open-benchmark', benchmarkId: string): void;
  /** A compiled program, as an unsaved query — the SPARQL tab's last button. */
  (e: 'open-in-query', sparql: string): void;
}>();

const ruleSetsStore = useRuleSetsStore();
const benchmarksStore = useBenchmarksStore();
const librariesStore = useLibrariesStore();
const apiClient = useApiClient();
const config = useRuntimeConfig();
const draftsStore = useCallableDrafts();
const browserDefaults = useBrowserDefaults();
const { activeLibraryId, activeLibraryName } = useActiveLibrary();
const { autoDiscoverFromRule } = usePrefixManager();

const INFERENCE_FORMATS = [
  { value: 'application/n-triples', label: 'N-Triples' },
  { value: 'text/turtle', label: 'Turtle' },
  { value: 'application/rdf+xml', label: 'RDF/XML' },
  { value: 'application/ld+json', label: 'JSON-LD' },
];

/*
 * What "create test" and "create benchmark" freeze, said in the screen's own
 * words. The generic phrasing talks about "this recipe", which is a word for
 * the run strip that only the strip's author uses.
 */
const CREATE_TITLES: Partial<Record<CreateTarget, string>> = {
  test: 'Create a test with this rule set using the selected inputs',
  benchmark: 'Create a benchmark with this rule set using the selected inputs',
};

// --- Entity state -----------------------------------------------------------

const ruleSetIdValue = ref<string | null>(null);
const ruleSetName = ref('');
const ruleSetDescription = ref('');
const ruleSetLibraryId = ref('');
/** When the rule set was made and last changed, and by whom, for the Details footer. */
const ruleSetStamps = ref<EntityStamps>(NO_STAMPS);
const ruleSetLoading = ref(false);
const ruleSetConcurrency = ref<string | null>(null);
const ruleSetCurrentVersionId = ref<string | null>(null);
const currentVersionNumberForDisplay = ref<number | null>(null);
const ruleSetVersions = ref<RuleSetVersion[]>([]);
const versionOptions = ref<Array<{
  value: string;
  label: string;
  version: number;
  comment?: string | null;
  dateModified?: string | null;
  createdBy?: string | null;
}>>([]);
const selectedVersionId = ref<string | null>(null);

// --- The document -----------------------------------------------------------

/*
 * The document is the rule set. It is owned here rather than in a child
 * because it is what gets autosaved into a scratch record, what gets run, and
 * what gets saved — three things that all live at this level.
 */
const srlDocument = ref('');
const tupleSeeds = ref('');
const tuplesEnabled = ref(false);

/*
 * The deployment's rule-tuples setting. A stored version, a saved draft or a
 * stale toggle can all still claim the extension is on; on a build that
 * withholds it none of them may turn it on here, because the API refuses every
 * request that carries the field and the editor would be offering something no
 * save could keep. Every assignment to `tuplesEnabled` goes through
 * `applyTuplesEnabled`, so the ref is false throughout such a build and the
 * request bodies below carry `tuples: false` with no seeds.
 */
const { isEnabled: featureEnabled } = useFeatureFlags();
const ruleTuplesAllowed = computed(() => featureEnabled('ruleTuples'));
function applyTuplesEnabled(next: boolean) {
  tuplesEnabled.value = next && ruleTuplesAllowed.value;
}
const inferenceFormat = ref<string>('application/n-triples');

/*
 * The run inputs — named tuples and a data graph.
 *
 * Both are *arguments*, not definition: they have the same relationship to this
 * rule set that an argument set has to a query, which is why neither is in the
 * document and both are edited in the Inputs tab. Each is either a saved entity
 * (reproducible, and a real thing in the library's Tuples / Data sections) or
 * inline text (ephemeral: it lives in this browser's scratch record and never
 * in the library until it is saved). Never both — `source` is the one fact that
 * says which, and the server rejects a request naming a saved version *and*
 * inline content rather than picking a winner.
 */
const tupleSource = ref<InputSource>('inline');
const tupleSetVersionId = ref<string | null>(null);
const tupleSetOptions = ref<TupleSetOption[]>([]);
/** The selected tuple set's rows, as SRL — read-only, and what a run is given. */
const savedTuplePreview = ref('');
const savingTupleSet = ref(false);

const dataSource = ref<InputSource>('inline');
const dataGraphVersionId = ref<string | null>(null);
const dataGraphInline = ref('');
const dataGraphInlineFormat = ref<DataGraphFormat>('text/turtle');
const dataGraphOptions = ref<DataGraphOption[]>([]);
/** The selected data graph's content, so the Inputs tab can show it. */
const savedDataPreview = ref('');
/** The format the saved graph is stored in, which need not be the inline picker's. */
const savedDataFormat = ref<string>('text/turtle');
const savingDataGraph = ref(false);
const savingTest = ref(false);
const savingBenchmark = ref(false);
/** The saved version's text, so "has this been edited?" is answerable. */
const loadedVersionDocument = ref<string>('');

const hasDocument = computed(() => srlDocument.value.trim().length > 0);

/**
 * The shapes this document declares, for the Inputs tab's bind-time note.
 *
 * Read off the text rather than off an analysis pass: the note is about what is
 * on screen right now, and a shape typed a keystroke ago is exactly the one
 * someone is about to bind a tuple set to.
 */
const tupleDeclarations = computed(() => parseTupleDeclarations(srlDocument.value));

// --- Live analysis ----------------------------------------------------------

/*
 * One parse feeds the gutter, the outline, the graph and the footer, so they
 * can never disagree about what the document says.
 */
const { analysis, blocks, stratification, validationState, parseError } = useSrlAnalysis(
  srlDocument,
  tuplesEnabled,
);

// --- The editor -------------------------------------------------------------

/*
 * SRL's own grammar, which is what colours `RULE`, `DATA` and `TUPLE(…)` and
 * what folds a rule's head and body. The document was highlighted with the
 * SPARQL grammar until #157: close enough for the terms a body is made of, and
 * silent on everything that makes the document SRL.
 *
 * Asked for by media type rather than imported, so that swap lives in
 * `lib/codeLanguage.ts` with every other one — this file says which language
 * each editor holds, and that file says which grammar answers for it.
 *
 * Computed rather than fixed because `tuplesEnabled` is a property of the
 * document: `TUPLE( … )` is sqlib's extension rather than SPARQL-RL, and the
 * completion list must offer it on exactly the terms the same rule set is
 * parsed with server-side. `vue-codemirror` applies this prop through a
 * compartment, so a change reconfigures the live editor rather than rebuilding
 * it, and the document and cursor survive toggling.
 *
 * `sparqlConversions` is on because this is the box a query gets pasted into.
 * A rule is a CONSTRUCT with the serial numbers filed off, so the way people
 * arrive here is with SPARQL in the clipboard, and the grammar knows the four
 * habits that survives the paste — `BIND`, `FILTER NOT EXISTS`, `CONSTRUCT`
 * and `INSERT DATA` — well enough to name the SRL spelling and offer the edit.
 * The underline was there without it; what the flag adds is the sentence that
 * says which SRL form means the same thing, and a click that writes it.
 *
 * It does not make the document *valid*: the footer's verdict still comes from
 * the server parse in `useSrlAnalysis`, which is the parser the rule set is
 * actually run with. This is the same check arriving sooner and pointing at a
 * span rather than at a line.
 */
const editorView = shallowRef<EditorView | null>(null);
const extensions = computed<Extension[]>(() => [
  ...languageExtensionsFor('application/srl', {
    tuples: tuplesEnabled.value,
    sparqlConversions: true,
  }),
  rdfSyntaxHighlighting,
  stratumGutter(),
  useCommentKeymap(),
  useEditorKeymaps(),
  /*
   * Run-on-keystroke. Appended to the array after the fact while this was a
   * `shallowRef`, because `run` is declared far below; it is folded in here now
   * that the extensions are computed, which is safe because `run` is a hoisted
   * function declaration and this getter does not evaluate during setup.
   */
  useExecuteKeymap(() => run()),
]);
/*
 * The Inputs tab's two editors, which hold two different languages: the seed
 * rows are SRL — `TUPLE( … )` and the prologue above them — while the data
 * graph beside them is Turtle. Only the first of those has a grammar of its
 * own here; the graph keeps the SPARQL skin it has always had, which reads its
 * terms correctly and its `@prefix` lines approximately.
 */
const tupleExtensions = computed<Extension[]>(() => [
  ...languageExtensionsFor('application/srl', {
    tuples: tuplesEnabled.value,
    sparqlConversions: true,
  }),
  rdfSyntaxHighlighting,
]);
/*
 * The Inputs tab's data box holds an RDF graph, so it is parsed in the format
 * the graph is in — the inline picker's, or the saved version's. A computed so
 * that switching either re-parses: since the grammars carry a parse-error
 * linter, a graph read with the wrong grammar is underlined from end to end.
 */
const inputExtensions = computed<Extension[]>(() => [
  ...languageExtensionsFor(dataSource.value === 'saved' ? savedDataFormat.value : dataGraphInlineFormat.value),
  rdfSyntaxHighlighting,
]);
const readOnlyExtensions = shallowRef<Extension[]>([
  ...languageExtensionsFor('application/sparql-query'),
  rdfSyntaxHighlighting,
  EditorState.readOnly.of(true),
]);

/*
 * The rules screen keeps one editor and swaps rule sets through it, so without
 * this the first Ctrl-Z after switching brings the previous rule set's SRL
 * back. See `useEditorDocumentKey`.
 */
const { documentKey: editorDocumentKey, noteUserEdit: noteDocumentEdit } = useEditorDocumentKey(
  () => [props.scratchId ?? '', ruleSetIdValue.value ?? '', selectedVersionId.value ?? ''].join('|'),
  () => srlDocument.value,
);

/** What the editor types into; a load writing `srlDocument` is not this. */
function applyEditedDocument(value: string) {
  noteDocumentEdit();
  srlDocument.value = value;
}

/** Where the Prefix Manager's "Add to editor" lands while this screen is up. */
useEditorAsPrefixTarget({
  label: 'the rule set',
  contentType: 'application/srl',
  read: () => srlDocument.value,
  write: applyEditedDocument,
});

const handleEditorReady = (view: EditorView) => {
  editorView.value = view;
  pushBands();
};

/** The stratum band beside each rule, redrawn whenever the analysis changes. */
const pushBands = () => {
  const view = editorView.value;
  if (!view) return;
  /*
   * A document that does not stratify has no strata to band. What the gutter
   * says instead is which rules are on a cycle; the rest are left unmarked
   * rather than painted a stratum they do not have.
   */
  const unstratified = stratification.value?.stratified === false;
  const cycleRules = cycleRuleIds.value;
  const bands: StratumBand[] = blocks.value
    .filter((block) => !unstratified || block.kind === 'data' || cycleRules.has(block.id))
    .map((block) => ({
      startLine: block.startLine,
      endLine: block.endLine,
      stratum: block.stratum,
      kind: block.kind,
      label: block.label,
      inCycle: unstratified && cycleRules.has(block.id),
    }));
  view.dispatch({ effects: setStratumBands.of(bands) });
};

watch([blocks, stratification], pushBands);

/** Put the cursor on a line and bring it into view — the outline and DAG do this. */
const goToLine = (line: number) => {
  const view = editorView.value;
  if (!view || line < 1) return;
  if (line > view.state.doc.lines) return;
  const position = view.state.doc.line(line).from;
  view.dispatch({
    selection: { anchor: position },
    effects: EditorView.scrollIntoView(position, { y: 'center' }),
  });
  view.focus();
};

// --- Scratch records and drafts --------------------------------------------

interface RulesScratchBody {
  /** The rule set as one SRL document. */
  srl?: string;
  tupleSeeds?: string;
  tuplesEnabled?: boolean;
  inferenceFormat?: string;
  /*
   * The data graph the document runs against. Inline content is browser-local
   * by design — the library never stores it until it is promoted — so scratch
   * is exactly where it belongs.
   */
  dataGraphVersionId?: string | null;
  dataGraphInline?: string;
  dataGraphInlineFormat?: DataGraphFormat;
  /**
   * Which half of each input is live. Kept beside the values rather than
   * inferred from "which one is non-empty": picking a saved graph while inline
   * text is still in the record has to survive a reload as a *choice*.
   */
  tupleSource?: InputSource;
  tupleSetVersionId?: string | null;
  dataSource?: InputSource;
  /**
   * Pre-document scratch records, kept only so one already in a browser is
   * migrated rather than dropped. Their parts were always fragments of one
   * document, saved separately.
   */
  dataBlocks?: string[];
  rules?: string[];
}

/**
 * Fold a pre-document scratch body into one SRL document.
 *
 * Each part carried its own prologue (they were separate editors), so the
 * result repeats PREFIX lines. That is legal SRL — declarations may sit between
 * rules — and it is left as the author wrote it rather than deduplicated,
 * because rewriting someone's text on load is how you lose the one prefix that
 * was deliberately different.
 */
function documentFromParts(body: RulesScratchBody): string {
  return [...(body.dataBlocks ?? []), ...(body.rules ?? [])]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join('\n\n');
}

const {
  isScratch,
  hydrating: hydratingScratch,
  savedAt: scratchSavedAt,
  flush: flushScratch,
} = useScratchRecord({
  scratchId: () => props.scratchId ?? null,
  missingMessage: 'That scratch rule set is not in this browser',
  track: [
    srlDocument,
    tupleSeeds,
    tuplesEnabled,
    inferenceFormat,
    ruleSetName,
    tupleSource,
    tupleSetVersionId,
    dataSource,
    dataGraphVersionId,
    dataGraphInline,
    dataGraphInlineFormat,
  ],
  hydrate: (record) => {
    const body = (record.body ?? {}) as RulesScratchBody;
    ruleSetName.value = record.name;
    const migrated = documentFromParts(body);
    srlDocument.value = body.srl ?? migrated;
    tupleSeeds.value = body.tupleSeeds ?? '';
    applyTuplesEnabled(body.tuplesEnabled ?? false);
    inferenceFormat.value = body.inferenceFormat ?? 'application/n-triples';
    tupleSource.value = body.tupleSource ?? (body.tupleSetVersionId ? 'saved' : 'inline');
    tupleSetVersionId.value = body.tupleSetVersionId ?? null;
    dataGraphVersionId.value = body.dataGraphVersionId ?? null;
    dataGraphInline.value = body.dataGraphInline ?? '';
    dataGraphInlineFormat.value = body.dataGraphInlineFormat ?? 'text/turtle';
    // A record written before the toggle existed picked its side by which
    // field was filled, so read it back the same way rather than defaulting a
    // saved selection into an empty inline editor.
    dataSource.value = body.dataSource ?? (body.dataGraphVersionId ? 'saved' : 'inline');
  },
  collect: (record) => ({
    name: ruleSetName.value || record.name,
    body: {
      srl: srlDocument.value,
      tupleSeeds: tupleSeeds.value,
      tuplesEnabled: tuplesEnabled.value,
      inferenceFormat: inferenceFormat.value,
      tupleSource: tupleSource.value,
      tupleSetVersionId: tupleSetVersionId.value,
      dataSource: dataSource.value,
      dataGraphVersionId: dataGraphVersionId.value,
      dataGraphInline: dataGraphInline.value,
      dataGraphInlineFormat: dataGraphInlineFormat.value,
    },
  }),
});

/*
 * A saved rule set gets the same browser-local safety net a saved
 * query does: edits are a draft until they are saved, and a draft survives
 * a reload. Copied in behaviour, not in code, from the query work area — the
 * bodies differ, the lifecycle does not.
 */
/** What the editor holds now, in the shape a draft records it. */
function editorBody(): RulesScratchBody {
  return {
    srl: srlDocument.value,
    tupleSeeds: tupleSeeds.value,
    tuplesEnabled: tuplesEnabled.value,
    inferenceFormat: inferenceFormat.value,
    tupleSource: tupleSource.value,
    tupleSetVersionId: tupleSetVersionId.value,
    dataSource: dataSource.value,
    dataGraphVersionId: dataGraphVersionId.value,
    dataGraphInline: dataGraphInline.value,
    dataGraphInlineFormat: dataGraphInlineFormat.value,
  };
}

/**
 * Put a body back into the editor: the document, and the tuple seeds and
 * toggle when the body carries them.
 */
function applyEditorBody(body: RulesScratchBody) {
  if (typeof body.srl === 'string') srlDocument.value = body.srl;
  tupleSeeds.value = body.tupleSeeds ?? tupleSeeds.value;
  if (body.tuplesEnabled !== undefined) applyTuplesEnabled(body.tuplesEnabled);
}

const documentMatchesVersion = () =>
  srlDocument.value.trim() === (loadedVersionDocument.value ?? '').trim();

/*
 * The draft lifecycle every versioned work area shares: autosave, undo-to-saved,
 * Discard, and hydration that does not count as typing. "Saved" is the
 * document of the version on screen, and Discard puts that document back.
 */
const {
  hydrating: hydratingVersion,
  locallySavedAt,
  openDraft,
  editCount,
  notPersisted: draftNotKept,
  removeDraft,
  hydrate,
  restoreDraft,
  discardDraft: discardEntityDraft,
} = useEntityDraft<RulesScratchBody>({
  section: 'rule',
  id: () => ruleSetIdValue.value,
  // A scratch record being read in is not typing on a saved rule set either.
  enabled: () => !isScratch.value && !hydratingScratch.value,
  libraryId: () => ruleSetLibraryId.value || null,
  name: () => ruleSetName.value,
  description: () => ruleSetDescription.value,
  editorBody,
  applyBody: applyEditorBody,
  // Typing back to what is saved is an undo, not an edit; leaving a draft
  // behind would keep the dot lit over a body identical to the version.
  matchesSaved: documentMatchesVersion,
  savedBody: () => ({ srl: loadedVersionDocument.value }),
  sources: [srlDocument, tupleSeeds, tuplesEnabled],
  resultKind: 'GRAPH',
});

const draftBody = computed(() => {
  const body = openDraft.value?.body;
  return body && typeof body === 'object' ? (body as RulesScratchBody) : null;
});

/** Throw the unsaved edits away and go back to the saved version. */
function discardDraft() {
  discardEntityDraft();
  toast.success('Draft discarded');
}

function hydrateDocument(text: string) {
  hydrate(() => { srlDocument.value = text; });
}

/** Show a saved version's body — the Details tab's version rows. */
function showVersionBody(versionId: string) {
  if (versionId !== selectedVersionId.value) {
    selectedVersionId.value = versionId;
    return;
  }
  hydrateDocument(loadedVersionDocument.value);
}

/*
 * The note on a version, written from the row that displays it.
 *
 * Save collects nothing now — it is one click — so this is where a version
 * gets its comment, against the version it describes and at any time after it
 * exists. A version's document is frozen; the comment is the one field a PATCH
 * may carry. Optimistic, with the old note put back if the write fails.
 */
async function annotateVersion({ value, comment }: { value: string; comment: string | null }) {
  const id = ruleSetIdValue.value;
  const option = versionOptions.value.find((entry) => entry.value === value);
  if (!id || isScratch.value || !option) return;

  const previous = option.comment ?? null;
  const apply = (next: string | null) => {
    versionOptions.value = versionOptions.value.map((entry) => (
      entry.value === value ? { ...entry, comment: next } : entry
    ));
    ruleSetVersions.value = ruleSetVersions.value.map((entry) => (
      entry.id === value ? { ...entry, comment: next } : entry
    ));
  };
  apply(comment);

  try {
    await apiClient.patchRuleSetVersion(id, option.version, { comment });
  } catch (error) {
    apply(previous);
    console.error('[RuleSetWorkArea] Failed to save the version note', error);
    toast.error('Failed to save the note');
  }
}

/** Go back to the draft after looking at a saved version. */
function restoreDraftBody() {
  if (typeof draftBody.value?.srl !== 'string') return;
  restoreDraft();
}

// --- Panels -----------------------------------------------------------------

const workAreaRef = ref<HTMLElement | null>(null);
/*
 * The same handle, the same floors and the same persistence shape as the query
 * screen's. Two screens that look identical and drag differently is the
 * divergence users notice; see `usePanelResize`.
 */
const {
  panelWidthPercent: leftPanelWidth,
  startResize: startVerticalResize,
  isResizing: isResizingVertical,
  collapsed: rightPanelCollapsed,
  resetWidth: resetPanelWidth,
} = usePanelResize({
  containerRef: workAreaRef,
  storageKey: 'ruleSet',
  collapsible: true,
  initialWidthPercent: 62,
});
/*
 * With no tab remembered, Inputs opens. Opening a rule set, the next thing
 * you want is to run it against something, and the Inputs tab is where the
 * one selection this screen makes for you can be seen and changed.
 */
const RULE_SET_INSPECTOR_TABS = ['details', 'inputs', 'stratification', 'sparql', 'results', 'code', 'tests'] as const;
type RuleSetInspectorTab = (typeof RULE_SET_INSPECTOR_TABS)[number];
/** Kept per rail, so a visit to another rail or another rule set keeps the tab. */
const activeTab = useRememberedTab<RuleSetInspectorTab>('ruleSet', RULE_SET_INSPECTOR_TABS, 'inputs');
const inspectorRef = ref<InstanceType<typeof RuleSetInspectorPanel> | null>(null);

/**
 * The current rule, shared by the graph and the footer's stratum chip.
 *
 * They are the same act on the same selection; two selections would let the
 * chip focus a tab that is highlighting something else.
 */
const selectedRuleId = ref<string | null>(null);

const showDiffPane = ref(false);

/** Show a tab, expanding the panel if it is closed — a tab nobody can see is not shown. */
const editorExpansion = useEditorExpand();

/*
 * The pop-out is named rather than given a generated id: Diff enlarges the
 * editor from outside the slot that would hand it one.
 */
const RULE_SET_EDITOR_REGION = 'rule-set-editor';

/** The diff is a pop-out view; the page below has no room for it. */
function handleExpandedChange(value: boolean) {
  if (!value) showDiffPane.value = false;
}

/** The run row asks, because it is drawn outside the region that knows. */
const editorExpanded = computed(() => editorExpansion.isExpanded(RULE_SET_EDITOR_REGION));

function focusTab(tab: RuleSetInspectorTab) {
  /*
   * The tabs are in the right-hand panel, which a popped-out editor covers.
   * Asking for one is asking to see it, so the pop-out gets out of the way
   * first rather than switching a tab nobody can look at.
   */
  editorExpansion.collapse();
  activeTab.value = tab;
  rightPanelCollapsed.value = false;
}

// --- Details ----------------------------------------------------------------

const libraryLookup = computed(() => {
  const map = new Map<string, Library>();
  for (const library of librariesStore.libraries.value) map.set(library.id, library);
  return map;
});

const ruleSetLibraryName = computed(() => {
  const id = ruleSetLibraryId.value;
  if (!id) return activeLibraryName.value;
  return libraryLookup.value.get(id)?.name ?? id;
});

const detailsProps = computed(() => ({
  name: ruleSetName.value,
  description: ruleSetDescription.value,
  isScratch: isScratch.value,
  libraryName: ruleSetLibraryName.value,
  entityId: isScratch.value ? null : ruleSetIdValue.value,
  versionOptions: versionOptions.value.map((option) => ({
    value: option.value,
    label: String(option.version),
    comment: option.comment ?? null,
    dateModified: option.dateModified,
    createdBy: option.createdBy ?? null,
  })),
  ...(isScratch.value ? NO_STAMPS : ruleSetStamps.value),
  selectedVersion: selectedVersionId.value,
  currentVersion: ruleSetCurrentVersionId.value,
  canAnnotateVersions: !isScratch.value && !!ruleSetIdValue.value,
  editCount: editCount.value,
  draftSavedAt: locallySavedAt.value,
  draftSelected: editCount.value > 0 && !documentMatchesVersion(),
}));

// --- The graph --------------------------------------------------------------

/** Every rule on a cycle that stops the document stratifying. */
const cycleRuleIds = computed(
  () => new Set((stratification.value?.cycles ?? []).flatMap((cycle) => cycle.rules)),
);

const ruleBlocks = computed(() => blocks.value.filter((block) => block.kind === 'rule'));

const graphNodes = computed<StratificationPanelNode[]>(() =>
  ruleBlocks.value.map((block) => ({
    id: block.id,
    inCycle: cycleRuleIds.value.has(block.id),
    name: block.name,
    label: block.label,
    stratum: block.stratum,
    monotonicity: block.monotonicity,
    runOnce: block.runOnce === true,
    line: block.startLine,
    code: documentSlice(block.startLine, block.endLine),
  })),
);

/*
 * The stratifier reports patterns in expanded IRIs, since that is what it
 * compares; they are shown in the document's own prefixes, as written.
 */
const documentPrefixes = computed(() => readProloguePrefixes(srlDocument.value));

const graphEdges = computed(() =>
  (stratification.value?.edges ?? []).map((edge) => ({
    ...edge,
    reasons: (edge.reasons ?? []).map((reason) => compactReason(reason, documentPrefixes.value)),
  })),
);

const graphCycles = computed<SrlStratificationCycle[]>(() =>
  (stratification.value?.cycles ?? []).map((cycle) => {
    const compactEdge = (edge: SrlStratificationCycle['edges'][number]) => ({
      ...edge,
      reasons: edge.reasons.map((reason) => compactReason(reason, documentPrefixes.value)),
    });
    return { ...cycle, edges: cycle.edges.map(compactEdge), witness: (cycle.witness ?? []).map(compactEdge) };
  }),
);

/*
 * When the analysis last landed, for the Stratification header's "computed 1m
 * ago". Stamped from the blocks rather than from a timer, so it says when the
 * picture was last true rather than how long the tab has been open.
 */
const analysedAt = ref<string | null>(null);
watch([blocks, stratification], () => { analysedAt.value = new Date().toISOString(); });

/** The lines a block occupies, for the graph's source pane. */
function documentSlice(startLine: number, endLine: number): string {
  return srlDocument.value
    .split('\n')
    .slice(Math.max(0, startLine - 1), endLine)
    .join('\n');
}

// --- Saving -------------------------------------------------------------

const isSaving = ref(false);

/**
 * A scratch item still wearing the name `+ New` gave it has to be named at
 * save — the same rule, and the same pattern, as a scratch query.
 */
const UNTITLED_PATTERN = /^Untitled rule set \d+$/;
const needsName = computed(() => isScratch.value && UNTITLED_PATTERN.test(ruleSetName.value.trim()));

const canSave = computed(() => {
  if (!hasDocument.value || isSaving.value) return false;
  if (isScratch.value) return Boolean(activeLibraryId.value);
  // Saving an unchanged document would mint a version identical to the
  // last one. Nothing to save is a disabled button, not an error.
  return Boolean(ruleSetIdValue.value) && editCount.value > 0;
});

function promptForNameInDetails() {
  activeTab.value = 'details';
  rightPanelCollapsed.value = false;
  void Promise.resolve().then(() => inspectorRef.value?.focusName());
}

/**
 * Save: mint the rule set if it has no identity yet, then post the document
 * to the SRL import route, which splits it, mints the rules and data blocks,
 * and names them. Saving a draft and saving a scratch item are the
 * same import — only whether the entity already exists differs.
 */
/*
 * Save. It takes nothing: the bar collects no note and no name, so a new
 * version starts without a comment and gets one — if it deserves one — from
 * its row in the Details tab afterwards.
 */
async function save() {
  if (!canSave.value) return;
  isSaving.value = true;
  try {
    if (isScratch.value) {
      await saveScratch();
      return;
    }
    const id = ruleSetIdValue.value!;
    const response = await apiClient.importRuleSetSrl(id, srlDocument.value, {
      comment: null,
      tuples: tuplesEnabled.value,
    });
    removeDraft();
    toast.success(`Saved v${response.version} (${response.ruleCount} rules)`);
    await loadRuleSetVersions(id);
    selectedVersionId.value = response.ruleSetVersionId;
    await loadDocumentForSelectedVersion();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to save');
  } finally {
    isSaving.value = false;
  }
}

async function saveScratch() {
  const libraryId = activeLibraryId.value!;
  const name = ruleSetName.value.trim() || 'Untitled rule set';
  const scratchRecordId = props.scratchId ?? null;

  flushScratch();
  try {
    const created = await apiClient.createRuleSet({ name, description: null, isPartOf: [libraryId] });
    await apiClient.importRuleSetSrl(created.data.id, srlDocument.value, {
      comment: null,
      tuples: tuplesEnabled.value,
    });
    /*
     * Only now is the scratch record safe to drop. A failure above leaves it
     * exactly where it was — the user's text is never the thing that gets lost,
     * even when the rule set entity was already created.
     */
    if (scratchRecordId) draftsStore.remove(scratchRecordId);
    toast.success(`Saved “${name}” as v1`);
    emit('scratch-saved', { id: created.data.id, name, libraryId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save';
    toast.error(`Could not save “${name}”: ${message}`);
  }
}

// --- Diff -------------------------------------------------------------------

/* What the Diff button compares — the one rule every versioned editor uses. */
const diffPlan = computed<DiffPlan | null>(() => {
  if (isScratch.value || !ruleSetIdValue.value) return null;
  return planVersionDiff({
    hasEdits: !documentMatchesVersion(),
    open: selectedVersionNumber.value,
    current: currentVersionNumberForDisplay.value,
    versions: versionOptions.value.map((option) => option.version),
  });
});

/** What Diff compares, named on the button; empty is what disables it. */
const diffButtonTitle = computed(() =>
  diffPlan.value ? `Diff ${diffPlan.value.left.label} → ${diffPlan.value.right.label}` : '',
);

const diffLeft = ref<{ label: string; text: string | null }>({ label: '', text: null });
const diffRight = ref<{ label: string; text: string | null }>({ label: '', text: null });
const diffTextError = ref<string | null>(null);
const previewResult = ref<RuleSetSrlPreview | null>(null);
const previewError = ref<string | null>(null);
let diffSeq = 0;

/** A side's text: the draft and the open version are already on screen; anything else is fetched. */
async function diffText(id: string, side: DiffPlanSide): Promise<string> {
  if (side.draft) return srlDocument.value;
  if (side.version === selectedVersionNumber.value) return loadedVersionDocument.value;
  const response = await apiClient.exportRuleSetSrl(id, { version: side.version, prologue: prologueFor(id) });
  return response.srl;
}

async function openDiff() {
  const plan = diffPlan.value;
  const id = ruleSetIdValue.value;
  if (!plan || !id) return;
  const seq = ++diffSeq;
  diffLeft.value = { label: plan.left.label, text: null };
  diffRight.value = { label: plan.right.label, text: null };
  diffTextError.value = null;
  previewResult.value = null;
  previewError.value = null;
  // The diff is the pop-out's other view: it opens over the editor, which
  // stays mounted underneath rather than being torn down for a comparison.
  showDiffPane.value = true;
  editorExpansion.expand(RULE_SET_EDITOR_REGION);

  // Against a draft, also ask what saving it would detach — the one thing a
  // text diff cannot show.
  if (plan.right.draft) {
    apiClient.previewRuleSetSrl(
      id,
      srlDocument.value,
      plan.left.version,
      { tuples: tuplesEnabled.value },
    ).then(
      (result) => { if (seq === diffSeq) previewResult.value = result; },
      (error) => {
        if (seq === diffSeq) previewError.value = error instanceof Error ? error.message : 'Could not preview the changes';
      },
    );
  }

  try {
    const [left, right] = await Promise.all([diffText(id, plan.left), diffText(id, plan.right)]);
    if (seq !== diffSeq) return;
    diffLeft.value = { label: plan.left.label, text: left };
    diffRight.value = { label: plan.right.label, text: right };
  } catch (error) {
    if (seq === diffSeq) diffTextError.value = error instanceof Error ? error.message : 'Could not load the versions';
  }
}

// --- Loading ----------------------------------------------------------------

const selectedVersionNumber = computed(
  () => versionOptions.value.find((option) => option.value === selectedVersionId.value)?.version ?? null,
);

const resetState = () => {
  ruleSetIdValue.value = null;
  ruleSetName.value = '';
  ruleSetDescription.value = '';
  ruleSetLibraryId.value = '';
  ruleSetStamps.value = NO_STAMPS;
  ruleSetVersions.value = [];
  versionOptions.value = [];
  selectedVersionId.value = null;
  ruleSetCurrentVersionId.value = null;
  currentVersionNumberForDisplay.value = null;
  ruleSetConcurrency.value = null;
  loadedVersionDocument.value = '';
  srlDocument.value = '';
  documentRuleSetId = null;
  tupleSeeds.value = '';
  applyTuplesEnabled(false);
  tupleSource.value = 'inline';
  tupleSetVersionId.value = null;
  savedTuplePreview.value = '';
  dataSource.value = 'inline';
  savedDataPreview.value = '';
  selectedRuleId.value = null;
  executionResult.value = null;
  executionTimestamp.value = null;
  executionSource.value = null;
  locallySavedAt.value = null;
};

const ensureLibraryPresent = async (libraryId: string | null) => {
  if (!libraryId || libraryLookup.value.has(libraryId)) return;
  try {
    await librariesStore.loadLibraries();
  } catch (error) {
    console.error('[RuleSetWorkArea] Failed to load libraries for rule set:', error);
  }
};

const loadRuleSetVersions = async (
  ruleSetId: string,
  request?: ReturnType<typeof apiClient.listRuleSetVersions>,
) => {
  try {
    const versions = await (request ?? apiClient.listRuleSetVersions(ruleSetId));
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    ruleSetVersions.value = sorted;
    versionOptions.value = sorted.map((entry) => ({
      value: entry.id,
      label: `Version ${entry.version}`,
      version: entry.version,
      comment: entry.comment ?? null,
      dateModified: entry.dateModified,
      createdBy: entry.createdBy ?? null,
    }));
    const currentMatch = sorted.find((entry) => entry.id === ruleSetCurrentVersionId.value);
    currentVersionNumberForDisplay.value = currentMatch?.version ?? sorted[0]?.version ?? null;
    if (!selectedVersionId.value || !sorted.some((entry) => entry.id === selectedVersionId.value)) {
      selectedVersionId.value = (currentMatch ?? sorted[0])?.id ?? null;
    }
    return sorted;
  } catch (error) {
    console.error('[RuleSetWorkArea] Failed to load rule set versions:', error);
    toast.error('Failed to load rule set versions');
    ruleSetVersions.value = [];
    versionOptions.value = [];
    selectedVersionId.value = null;
    return [];
  }
};

/**
 * Prefixes to render a generated document with.
 *
 * A version saved from a document comes back as written
 * (`documentSource: 'stored'`), and the server ignores the prologue for it:
 * the prefixes are the author's. Only an older version, or one built from a
 * list of rules, has its document generated from rules stored with expanded
 * IRIs, and needs a prologue to abbreviate against. On a reload of the rule
 * set already on screen it is taken from what the editor declares; on the
 * first load there is nothing of its own to take, and the default seeds it
 * with something usable.
 */
const DEFAULT_PROLOGUE = 'PREFIX : <http://example/>';

/** The PREFIX/BASE lines the document actually declares, in document order. */
function prologueLines(): string[] {
  return srlDocument.value
    .split('\n')
    .filter((line) => /^\s*(PREFIX|BASE)\b/i.test(line))
    .map((line) => line.trim());
}

/**
 * The declarations at the head of the document — its prologue proper.
 *
 * Not every PREFIX line in it: a rule stored as written (one that did not
 * parse, kept verbatim as a test case) carries its own PREFIX further down,
 * and sending that back as the prologue gets it rendered twice, then three
 * times, once more on every reload.
 */
function leadingPrologueLines(): string[] {
  const lines: string[] = [];
  for (const line of srlDocument.value.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^(PREFIX|BASE)\b/i.test(trimmed)) break;
    lines.push(trimmed);
  }
  return lines;
}

/**
 * The rule set whose document the editor holds, or null for anything else (a
 * draft, a cleared screen). The prologue is only carried into a load of *that*
 * rule set: carried into another one, it hands rule set B the prefixes rule set
 * A declared.
 */
let documentRuleSetId: string | null = null;

function prologueFor(ruleSetId: string): string {
  const lines = documentRuleSetId === ruleSetId ? leadingPrologueLines() : [];
  return lines.length ? lines.join('\n') : DEFAULT_PROLOGUE;
}

/*
 * Only the most recently started load may write to the editor: the watchers
 * below can fire twice in quick succession (rule set and version both
 * changing), and a slow earlier response landing after a fast later one shows
 * the wrong version's document.
 */
let loadSeq = 0;

/**
 * `prefetched` is the current version's document, requested alongside the rule
 * set itself on open; it is used only when current is what is selected.
 */
async function loadDocumentForSelectedVersion(prefetched?: ReturnType<typeof apiClient.exportRuleSetSrl>) {
  const id = ruleSetIdValue.value;
  if (!id) return;
  const seq = ++loadSeq;
  const prologue = prologueFor(id);
  const isCurrent = selectedVersionNumber.value === currentVersionNumberForDisplay.value;
  try {
    const response = await ((prefetched && isCurrent) ? prefetched : apiClient.exportRuleSetSrl(id, {
      version: selectedVersionNumber.value,
      prologue,
    }));
    if (seq !== loadSeq) return;
    // A reply without a document reads as an empty one rather than as
    // `undefined` in the editor, which everything downstream calls string
    // methods on.
    const srl = typeof response.srl === 'string' ? response.srl : '';
    loadedVersionDocument.value = srl;
    const draft = draftBody.value;
    /*
     * A draft wins over the saved text, because it is the newer of the two
     * and the one the author was last looking at. The version is still kept in
     * `loadedVersionDocument` so Discard and the version rows can get back to
     * it.
     */
    hydrate(() => {
      srlDocument.value = typeof draft?.srl === 'string' ? draft.srl : srl;
      documentRuleSetId = id;
      // Seeds are run input and no version stores them (#106), so the editor
      // keeps the rows it holds unless a draft brings its own.
      tupleSeeds.value = draft?.tupleSeeds ?? tupleSeeds.value;
      applyTuplesEnabled(draft?.tuplesEnabled ?? response.tuplesEnabled === true);
      locallySavedAt.value = openDraft.value?.updatedAt ?? null;
    });

    for (const warning of response.warnings ?? []) toast.warning(warning);
  } catch (error) {
    if (seq !== loadSeq) return;
    console.error('[RuleSetWorkArea] Failed to load the rule set document:', error);
    toast.error(error instanceof Error ? error.message : 'Failed to load the rule set document');
  }
}

/**
 * The data graph a saved rule set opens with.
 *
 * The draft's pick first, because it is this browser's and the newer of the
 * two; then the graph last picked here; then the rule set's browser default,
 * resolved to the version it would select now; then whatever is already
 * picked. See `composables/useBrowserDefaults.ts` and `lib/backendDefaults.ts`.
 */
async function applyDataGraphOnOpen(id: string) {
  const draft = draftBody.value;
  if (draft?.dataSource === 'saved' && draft.dataGraphVersionId) {
    dataSource.value = 'saved';
    dataGraphVersionId.value = draft.dataGraphVersionId;
    return;
  }
  if (draft?.dataSource === 'inline' && draft.dataGraphInline?.trim()) {
    dataSource.value = 'inline';
    dataGraphInline.value = draft.dataGraphInline;
    dataGraphInlineFormat.value = draft.dataGraphInlineFormat ?? 'text/turtle';
    return;
  }
  const lastPick = getLastDataGraph(id);
  const [pickedVersionId] = lastPick ? await browserDefaults.resolveDataGraphs([lastPick]) : [null];
  if (pickedVersionId && ruleSetIdValue.value === id) {
    dataSource.value = 'saved';
    dataGraphVersionId.value = pickedVersionId;
    return;
  }
  const { dataGraphs } = await browserDefaults.load('ruleSet', id);
  const [versionId] = await browserDefaults.resolveDataGraphs(dataGraphs.slice(0, 1));
  // Only if this is still the rule set open.
  if (versionId && ruleSetIdValue.value === id) {
    dataSource.value = 'saved';
    dataGraphVersionId.value = versionId;
  }
}

const loadRuleSet = async (id: string) => {
  if (!id) {
    resetState();
    return;
  }
  ruleSetLoading.value = true;
  /*
   * The three reads opening a rule set needs, started together. They used to
   * run one after another — rule set, then its library, then its versions,
   * then the document — so opening one cost four round trips, and the editor
   * sat under its loading scrim for all of them. The document is asked for
   * without a version, which the API answers with the current one: what an
   * open lands on unless a draft says otherwise.
   */
  const versionsRequest = apiClient.listRuleSetVersions(id);
  // Asked for before the editor changes hands, so `prologueFor` still sees
  // whose document is on screen: another rule set's prefixes are never sent.
  const documentRequest = apiClient.exportRuleSetSrl(id, { prologue: prologueFor(id) });
  // Either may go unused (a failed open, a non-current selection); neither
  // should surface as an unhandled rejection.
  versionsRequest.catch(() => {});
  documentRequest.catch(() => {});
  try {
    const { ruleSet, ifMatch } = await ruleSetsStore.fetchRuleSet(id);
    ruleSetIdValue.value = ruleSet.id;
    ruleSetName.value = ruleSet.name;
    ruleSetDescription.value = ruleSet.description ?? '';
    ruleSetLibraryId.value = Array.isArray(ruleSet.isPartOf) ? ruleSet.isPartOf[0] : ruleSet.isPartOf;
    ruleSetCurrentVersionId.value = (ruleSet.currentVersion ?? null) as string | null;
    ruleSetStamps.value = stampsOf(ruleSet);
    ruleSetConcurrency.value = ifMatch ?? ruleSetsStore.concurrency[ruleSet.id] ?? null;
    // An open can run twice for one rule set, and the key does not change on
    // the second, so the kept run is read here rather than left to the watcher.
    showLastRun(runCacheKey('rule-set', ruleSet.id));

    // The library only names where the rule set lives; nothing below waits on it.
    void ensureLibraryPresent(ruleSetLibraryId.value ?? null);
    await loadRuleSetVersions(ruleSet.id, versionsRequest);
    await loadDocumentForSelectedVersion(documentRequest);
    // Awaited, so the rule set counts as loaded only once its data pick is in place.
    await applyDataGraphOnOpen(ruleSet.id).catch(() => {});
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load rule set';
    console.error('[RuleSetWorkArea] Failed to load rule set:', error);
    toast.error(message);
    resetState();
    emit('ruleset-load-failed');
  } finally {
    ruleSetLoading.value = false;
  }
};

// --- Metadata ---------------------------------------------------------------

/**
 * Persist a rename from the Details tab.
 *
 * Details is now the only editor of the name and description — the dialog that
 * used to own them is gone with the ⋮ — so the tab has to write them, the way
 * the query editor's does. Debounced because it fires per keystroke, and held
 * back while the rule set is scratch or still loading: there is nothing to save
 * to yet, and the name rides along in the create call at save.
 */
let identitySaveHandle: ReturnType<typeof setTimeout> | null = null;

async function persistIdentity() {
  if (!ruleSetIdValue.value) return;
  try {
    await updateRuleSetWithRetry({
      name: ruleSetName.value,
      description: ruleSetDescription.value || null,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save name';
    console.error('[RuleSetWorkArea] Failed to save rule set details:', error);
    toast.error(message);
  }
}

watch([ruleSetName, ruleSetDescription], () => {
  if (isScratch.value || ruleSetLoading.value) return;
  if (identitySaveHandle) clearTimeout(identitySaveHandle);
  identitySaveHandle = setTimeout(() => {
    identitySaveHandle = null;
    void persistIdentity();
  }, 600);
});

const fetchLatestConcurrencyToken = async (id: string) => {
  try {
    const detail = await ruleSetsStore.fetchRuleSet(id);
    ruleSetCurrentVersionId.value = (detail.ruleSet.currentVersion ?? null) as string | null;
    ruleSetConcurrency.value = detail.ifMatch ?? ruleSetsStore.concurrency[id] ?? ruleSetConcurrency.value;
    return ruleSetConcurrency.value;
  } catch (error) {
    console.error('[RuleSetWorkArea] Failed to refresh concurrency token before update:', error);
    return ruleSetConcurrency.value ?? ruleSetsStore.concurrency[id] ?? null;
  }
};

const updateRuleSetWithRetry = async (payload: RuleSetUpdateInput) => {
  const id = ruleSetIdValue.value;
  if (!id) throw new Error('No rule set selected');

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let ifMatch = ruleSetConcurrency.value ?? ruleSetsStore.concurrency[id] ?? null;
    if (!ifMatch) ifMatch = await fetchLatestConcurrencyToken(id);
    try {
      const updated = await ruleSetsStore.updateRuleSet(id, payload, ifMatch);
      ruleSetConcurrency.value = ruleSetsStore.concurrency[id] ?? ruleSetConcurrency.value;
      return updated;
    } catch (error: unknown) {
      const err = error as { statusCode?: unknown; status?: unknown; response?: { status?: unknown }; data?: { expected?: unknown } };
      const statusCode = err.statusCode ?? err.status ?? err.response?.status ?? null;
      if (statusCode === 412 && attempt === 0) {
        const expectedToken = typeof err.data?.expected === 'string' && err.data.expected.trim()
          ? err.data.expected.trim()
          : null;
        if (expectedToken) {
          ruleSetsStore.concurrency[id] = expectedToken;
          ruleSetConcurrency.value = expectedToken;
        }
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error('Failed to update rule set after retry');
};

/*
 * Import from SPARQL.
 *
 * The dialog is given what the document *actually* declares rather than
 * `prologueFor()`'s fallback: abbreviating against a prefix the document
 * does not declare would produce a rule spelled `:foo` in a document with no
 * `:` binding, which is a document that no longer parses.
 */
const showImportDialog = ref(false);

function openImportDialog() {
  showImportDialog.value = true;
}


/**
 * Format the document in the browser, with the SRL grammar the editor
 * highlights with. The API's `/format` calls the same formatter.
 */
function formatDocument() {
  const document = srlDocument.value;
  if (!document.trim()) return;
  const result = formatCode(document, 'application/srl');
  if (!result) return;
  if ('error' in result) {
    toast.error(`Format failed: ${result.error}`);
    return;
  }
  /*
   * Compared without trailing whitespace, so that a press of Format on an
   * untouched rule set that differs only by its last newline is not an
   * unsaved edit.
   */
  if (result.text.trimEnd() === document.trimEnd()) {
    toast.info('Nothing to change — the rule set is already formatted');
    return;
  }
  applyEditedDocument(result.text);
  toast.success('Rule set formatted');
}

/**
 * Append an imported rule, and the prefixes it needs, to the document.
 *
 * The rule goes at the end — a rule set is order-independent, so appending is
 * the honest place for it — and any new PREFIX joins the existing prologue
 * rather than being stranded above the rule that uses it.
 */
function appendImportedRule(payload: {
  rule: string;
  prefixes: Array<{ prefix: string; namespace: string }>;
}) {
  const declarations = payload.prefixes.map(({ prefix, namespace }) => `PREFIX ${prefix}: <${namespace}>`);

  let text = srlDocument.value;
  if (declarations.length > 0) {
    const lines = text.split('\n');
    // After the last existing declaration, so the prologue stays one block.
    let lastPrologue = -1;
    lines.forEach((line, index) => {
      if (/^\s*(PREFIX|BASE)\b/i.test(line)) lastPrologue = index;
    });
    if (lastPrologue >= 0) {
      lines.splice(lastPrologue + 1, 0, ...declarations);
      text = lines.join('\n');
    } else {
      text = `${declarations.join('\n')}\n\n${text}`;
    }
  }

  const body = text.replace(/\s+$/, '');
  srlDocument.value = body ? `${body}\n\n${payload.rule}\n` : `${payload.rule}\n`;
  toast.success('Rule appended');
}

const isDeleting = ref(false);

const deleteRuleSet = async () => {
  if (!ruleSetIdValue.value) return;
  isDeleting.value = true;
  try {
    await ruleSetsStore.deleteRuleSet(ruleSetIdValue.value);
    toast.success('Rule set deleted');
    emit('ruleset-deleted');
    resetState();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete rule set';
    console.error('[RuleSetWorkArea] Failed to delete rule set:', error);
    toast.error(message);
  } finally {
    isDeleting.value = false;
  }
};

const copyRuleSetId = async () => {
  if (!ruleSetIdValue.value) return;
  try {
    await navigator.clipboard.writeText(ruleSetIdValue.value);
    toast.success('Rule Set ID copied');
  } catch (error) {
    console.error('[RuleSetWorkArea] Failed to copy rule set ID:', error);
    toast.error('Failed to copy Rule Set ID');
  }
};

/**
 * Turning the extension off with tuple content present warns and blocks rather
 * than discarding: a document containing `TUPLE( … )` cannot be parsed at all
 * with the extension off, so every later action would fail with a syntax error
 * whose cause is off-screen — and nothing here deletes what someone wrote.
 */
function setTuplesEnabled(next: boolean) {
  // The control is not drawn on a build that withholds the extension; this is
  // the backstop for anything that reaches the handler another way.
  if (!ruleTuplesAllowed.value) return;
  if (!next && (/\bTUPLE\s*\(/i.test(srlDocument.value) || tupleSeeds.value.trim())) {
    toast.error(
      'This rule set still uses TUPLE( … ). Remove the tuple rules and the initial tuples before '
      + 'turning the extension off — nothing is discarded for you.',
    );
    return;
  }
  applyTuplesEnabled(next);
}

// --- Execution --------------------------------------------------------------

// intentional any: executeRuleSet's schema-inferred result and the display
// component's local ExecutionResults interface are independently defined.
const executionResult = ref<any>(null);
/** The last run error, for the page tools; the screen shows it as a toast. */
const lastRunError = ref<string | null>(null);
const executionTimestamp = ref<string | null>(null);
/** What the shown run read, so a kept result still names its data. */
const executionSource = ref<string | null>(null);
const isExecuting = ref(false);

/**
 * The last run, kept in the browser between visits — the same bargain the
 * scratch store makes for unsaved bodies. One run per record, replaced by the
 * next; see `lib/lastRunCache.ts` for what it will and will not keep.
 */
interface CachedRuleSetRun {
  result: unknown;
  ranAt: string | null;
  /** The data the run read, by its name at run time. */
  source?: string | null;
}

const lastRunKey = computed(() => (isScratch.value
  ? runCacheKey('rule-set-scratch', props.scratchId)
  : runCacheKey('rule-set', ruleSetIdValue.value)));

/** What the cache holds for the open record, so a restore is not re-saved. */
let heldRun: string | null = null;

/** Show the run the cache holds for a record, or nothing. */
function showLastRun(key: string | null) {
  const restored = loadLastRun<CachedRuleSetRun>(key);
  heldRun = restored ? JSON.stringify(restored) : null;
  executionResult.value = restored?.result ?? null;
  executionTimestamp.value = restored?.ranAt ?? null;
  executionSource.value = restored?.source ?? null;
}

watch(
  lastRunKey,
  (key, previous) => {
    if (key !== previous) showLastRun(key);
  },
  { immediate: true },
);

watch([executionResult, executionTimestamp], ([result, ranAt]) => {
  // A run in progress clears the panel first; that is not a run to remember.
  if (!result) return;
  const run: CachedRuleSetRun = { result, ranAt, source: executionSource.value };
  const serialised = JSON.stringify(run);
  // Restoring is not running: re-writing here would move this record to the
  // front of the eviction queue every time it was merely looked at.
  if (serialised === heldRun) return;
  heldRun = serialised;
  saveLastRun(lastRunKey.value, run);
});

/**
 * Run: add everything the rules entail to the store.
 *
 * What runs is what is on screen. A saved version with no unsaved
 * edits runs through the rule set's own execute route; a draft or a scratch
 * document has no version to name, so it goes to the inline-execution route,
 * which splits it with the parser and runs it against an ephemeral store.
 * Saving changes which path runs, not what the document means.
 */
/**
 * The data-graph half of an execute request.
 *
 * Both routes take the same three fields, and both reject a request that names
 * a saved version *and* inline content — so this returns one or the other,
 * never a merge of what the two refs happen to hold. `source` decides, not
 * whichever ref happens to be non-empty: a saved graph selected while inline
 * text is still in the scratch record must send the version.
 */
function dataGraphRunInput(): {
  dataGraphVersionId?: string;
  dataGraphInline?: string;
  dataGraphInlineFormat?: DataGraphFormat;
} {
  if (dataSource.value === 'saved') {
    return dataGraphVersionId.value ? { dataGraphVersionId: dataGraphVersionId.value } : {};
  }
  const inline = dataGraphInline.value.trim();
  if (inline) return { dataGraphInline: inline, dataGraphInlineFormat: dataGraphInlineFormat.value };
  return {};
}

/**
 * The named-tuple half: the rows a run seeds the ephemeral tuple store with.
 *
 * A saved tuple set is resolved to its rows here rather than sent as a
 * reference, because the seed document is the shape both execute routes already
 * take. `lib/srlTupleRows.ts` owns the mapping between the two spellings.
 */
function tupleSeedsForRun(): string | null {
  if (!tuplesEnabled.value) return null;
  const text = tupleSource.value === 'saved' ? savedTuplePreview.value : tupleSeeds.value;
  return text.trim() ? text : null;
}

/*
 * Why Run is off, or null when it is on.
 *
 * A document that does not stratify is refused by the server before anything
 * is evaluated — there is no evaluation order to follow — so offering Run only
 * to report that refusal is a round trip spent on a known answer. The reason
 * says where the explanation is. The keyboard shortcut goes through `run()`,
 * which checks the same thing.
 */
const runDisabledReason = computed<string | null>(() => {
  if (!hasDocument.value) return 'Write a rule set first';
  if (analysis.value?.valid && stratification.value?.stratified === false) {
    return 'This rule set does not stratify, so it cannot be run. See the Stratification tab.';
  }
  return null;
});

async function run() {
  if (!hasDocument.value) {
    toast.error('Write a rule set first.');
    return;
  }
  if (runDisabledReason.value) {
    toast.error(runDisabledReason.value);
    focusTab('stratification');
    return;
  }
  const savedVersion = ruleSetVersions.value.find((entry) => entry.id === selectedVersionId.value);
  /*
   * The playground route takes the seed rows as SRL text, so a run with rows
   * goes there. A saved version with no rows runs by its own id.
   */
  const seeds = tupleSeedsForRun();
  const hasSeeds = (seeds ?? '').trim() !== '';
  const runsDocument = isScratch.value || !savedVersion || !documentMatchesVersion() || hasSeeds;

  isExecuting.value = true;
  executionResult.value = null;
  executionTimestamp.value = null;
  executionSource.value = dataSourceLabel();
  activeTab.value = 'results';
  rightPanelCollapsed.value = false;

  try {
    /*
     * The editor already discovers as you type; this covers the document that
     * arrived some other way — pasted whole, imported, or loaded and run
     * without an edit.
     */
    autoDiscoverFromRule(srlDocument.value, prefixSource.value);

    executionResult.value = runsDocument
      ? await apiClient.executeRulesPlayground({
        srl: srlDocument.value,
        tuples: tuplesEnabled.value,
        tupleSeeds: seeds,
        inferenceFormat: inferenceFormat.value,
        ...dataGraphRunInput(),
      })
      : await apiClient.executeRuleSet(ruleSetIdValue.value!, {
        version: savedVersion!.version,
        inferenceFormat: inferenceFormat.value,
        ...dataGraphRunInput(),
      });
    executionTimestamp.value = new Date().toISOString();
    toast.success('Rule set run');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to run rule set';
    console.error('[RuleSetWorkArea] Failed to run rule set:', error);
    lastRunError.value = message;
    toast.error(message);
  } finally {
    isExecuting.value = false;
  }
}

/*
 * The rule set's page tools, for an agent in this browser (WebMCP). They call
 * the same functions as the controls on this screen. See
 * docs/design/webmcp.md.
 */
usePageTools(editorTools({
  area: 'ruleSet',
  noun: 'rule set',
  language: 'SRL',
  getText: () => srlDocument.value,
  setText: applyEditedDocument,
  details: {
    getName: () => ruleSetName.value,
    setName: (name) => { ruleSetName.value = name; },
    getDescription: () => ruleSetDescription.value,
    setDescription: (description) => { ruleSetDescription.value = description; },
  },
  run: {
    start: async () => {
      lastRunError.value = null;
      await run();
    },
    result: () => summarizeRuleRun(executionResult.value),
    error: () => lastRunError.value,
    disabledReason: () => (isExecuting.value ? 'A run is already in progress' : runDisabledReason.value),
  },
  save: {
    start: save,
    canSave: () => canSave.value && !isSaving.value,
    needsName: () => needsName.value,
  },
  discard: {
    start: discardDraft,
    hasDraft: () => !isScratch.value && editCount.value > 0,
  },
  targets: {
    editor: '#rule-set-editor .cm-editor, .cm-editor',
    run: '[data-testid="run-bar-run"]',
    save: '[data-testid="save"]',
    name: '[data-testid="details-name"]',
    discard: '[data-testid="discard-draft"]',
  },
}));

useScreenReport(() => ({
  kind: 'ruleSet',
  id: isScratch.value ? (props.scratchId ?? null) : (ruleSetIdValue.value || null),
  name: ruleSetName.value,
  description: ruleSetDescription.value || null,
  state: isScratch.value ? 'scratch' : (editCount.value > 0 ? 'draft' : 'saved'),
  version: currentVersionNumberForDisplay.value,
  text: boundedText(srlDocument.value)?.text ?? null,
  textTruncated: boundedText(srlDocument.value)?.truncated ?? false,
  runBlocked: runDisabledReason.value,
  canSave: canSave.value,
  running: isExecuting.value,
  lastError: lastRunError.value,
}));

/*
 * A rule set is a rule set whether or not it has been saved: the draft points
 * at its scratch record, and the Prefix Manager still calls it a rule set.
 */
const prefixSource = computed(() =>
  prefixSourceToken(
    'rule-set',
    isScratch.value ? (props.scratchId ?? null) : (ruleSetIdValue.value || null),
  ),
);

/*
 * The Code tab.
 *
 * `POST /rule-sets/{id}/execute`, carrying the same fields Run sends: the
 * version on screen and the inference format. The base graph is the caller's
 * choice, not the screen's, so the tab offers both ways the route takes one —
 * RDF sent with the call, or a saved data graph named by IRI — never both,
 * because the route rejects a request naming both. Without either the rules
 * run on their own data blocks alone, which is rarely what a caller wants, so
 * neither variant leaves the graph out: each fills in what the run bar has, or
 * a placeholder to replace.
 */
const INLINE_DATA_PLACEHOLDER = '# The RDF to run the rules on, in the format below.';
const SAVED_GRAPH_PLACEHOLDER = '<data-graph-id>';

const codeVariants = computed<CodeSnippetVariant[]>(() => {
  const apiBaseUrl = String(config.public.apiBaseUrl).replace(/\/$/, '');
  const id = ruleSetIdValue.value || '<rule-set-id>';
  const url = `${apiBaseUrl}/rule-sets/${encodeURIComponent(id)}/execute`;
  const base: Record<string, unknown> = { inferenceFormat: inferenceFormat.value };
  if (selectedVersionNumber.value !== null) base.version = selectedVersionNumber.value;

  const inline = dataSource.value === 'inline' ? dataGraphInline.value.trim() : '';
  const savedGraph = dataGraphOptions.value.find((option) => option.versionId === dataGraphVersionId.value) ?? null;

  return [
    {
      id: 'inline',
      label: 'RDF in the request',
      note: inline
        ? 'Sends the RDF with the call. Nothing is saved, so the caller can run the rules on any data.'
        : 'Sends the RDF with the call. Replace the placeholder with the data to run the rules on.',
      request: {
        method: 'POST',
        url,
        body: {
          ...base,
          dataGraphInline: inline || INLINE_DATA_PLACEHOLDER,
          dataGraphInlineFormat: dataGraphInlineFormat.value,
        },
      },
    },
    {
      id: 'saved',
      label: 'Saved data graph',
      note: savedGraph
        ? `Runs on "${savedGraph.name}" by IRI, at its current version when the call is made. To pin a version, send dataGraphVersionId instead.`
        : 'Runs on a data graph saved in the library, by IRI, at its current version. Pick one in the run bar, or replace the placeholder.',
      request: {
        method: 'POST',
        url,
        body: { ...base, dataGraphId: savedGraph?.graphId ?? SAVED_GRAPH_PLACEHOLDER },
      },
    },
  ];
});

/** Opens on whichever way Run is currently getting its data. */
const codeDefaultVariantId = computed(() => (dataSource.value === 'saved' ? 'saved' : 'inline'));

const codeUnavailable = computed(() =>
  isScratch.value || !ruleSetIdValue.value
    ? 'This rule set has not been saved yet — save it to get a callable id.'
    : null,
);

/*
 * An unsaved document runs through the playground route in the app, which
 * takes the SRL text rather than an id. The snippet names the rule set, so it
 * runs the saved version — worth saying before someone wonders why their
 * latest rule had no effect.
 */
const codeDraftNote = computed(() => {
  if (codeUnavailable.value) return null;
  const savedVersion = ruleSetVersions.value.find((entry) => entry.id === selectedVersionId.value);
  if (!savedVersion || !documentMatchesVersion()) {
    return 'Draft — the snippet is correct, but it runs the saved version, not your unsaved edits.';
  }
  return null;
});

// --- Lifecycle --------------------------------------------------------------

watch(
  () => props.ruleSetId,
  (id) => {
    // A draft has no entity to load, and resetting would wipe the document the
    // scratch record just hydrated.
    if (isScratch.value) return;
    if (id) void recordPane.track(id, loadRuleSet(id));
    else {
      recordPane.cancel();
      resetState();
    }
  },
  { immediate: true },
);

watch(selectedVersionId, (versionId, previous) => {
  if (!versionId || versionId === previous || !ruleSetIdValue.value) return;
  // Opening a rule set picks its version and loads that document itself, from
  // the request it already has in flight; a second fetch here would race it.
  if (ruleSetLoading.value) return;
  executionResult.value = null;
  executionTimestamp.value = null;
  executionSource.value = null;
  void loadDocumentForSelectedVersion();
});

/**
 * The saved data graphs this rule set could run against.
 *
 * Scoped to the library the rule set is in — a data graph is library-scoped
 * like everything else, and offering another library's graphs would be
 * offering a run that reads across a boundary the rest of the app keeps.
 *
 * Only the current version of each graph is offered. Picking an *older*
 * version is a real need for a saved Test (issue #152), which names a version
 * id directly; it is not what the run bar on an editor is for.
 */
/** The library `dataGraphOptions` answered for. Until then a saved pick has no name yet. */
const dataGraphOptionsFor = ref<string | null | undefined>(undefined);
/** The library whose data graphs this rule set offers. */
const dataGraphLibrary = computed(() =>
  (isScratch.value ? activeLibraryId.value : (ruleSetLibraryId.value || activeLibraryId.value)) ?? null);
/** A saved pick's name is not known yet: the options for its library have not answered. */
const dataGraphOptionsPending = computed(() => dataGraphOptionsFor.value !== dataGraphLibrary.value);

async function loadDataGraphOptions() {
  const libraryId = dataGraphLibrary.value;
  if (!libraryId) {
    dataGraphOptions.value = [];
    dataGraphOptionsFor.value = null;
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
    // A failure here costs the dropdown its contents, not the editor its use:
    // inline data still works, and so does running with no data graph at all.
    console.warn('[RuleSetWorkArea] Failed to load data graphs:', error);
    dataGraphOptions.value = [];
  } finally {
    dataGraphOptionsFor.value = libraryId;
  }
}

/**
 * The saved tuple sets this rule set could run against.
 *
 * Same scoping and same "current version only" rule as the data graphs above,
 * and for the same reasons: both are library assets, and pinning an older
 * version is a saved Test's job, not a run bar's.
 */
async function loadTupleSetOptions() {
  const libraryId = isScratch.value ? activeLibraryId.value : (ruleSetLibraryId.value || activeLibraryId.value);
  if (!libraryId) {
    tupleSetOptions.value = [];
    return;
  }
  try {
    const sets = await apiClient.listTupleSets({ library: libraryId });
    const options = await Promise.all(
      sets.filter((set) => set.currentVersion).map(async (set) => {
        const versions = await apiClient.listTupleSetVersions(set.id);
        const current = versions.find((version) => version.id === set.currentVersion) ?? versions.at(-1);
        if (!current) return null;
        const rows = current.rowCount ?? 0;
        return {
          versionId: current.id,
          name: set.name,
          version: current.version,
          detail: `${rows} ${rows === 1 ? 'row' : 'rows'}`,
          tupleSetId: set.id,
          columns: current.tupleColumns ?? [],
        } satisfies TupleSetOption;
      }),
    );
    tupleSetOptions.value = options.filter((option): option is TupleSetOption => option !== null);
  } catch (error) {
    // Losing the dropdown costs the saved half of the choice, not the editor
    // its use: inline rows still work, and so does running with none at all.
    console.warn('[RuleSetWorkArea] Failed to load tuple sets:', error);
    tupleSetOptions.value = [];
  }
}

/*
 * What the Inputs tab shows on the Saved side, and what a run is given.
 *
 * Fetched rather than derived, because a version's rows are the version's, not
 * something the listing carries — and read back through
 * `lib/srlTupleRows.ts`, which is the one place the tabular spelling and the
 * SRL spelling are allowed to meet.
 */
async function loadSavedTuplePreview() {
  const option = tupleSetOptions.value.find((entry) => entry.versionId === tupleSetVersionId.value);
  if (!option) {
    savedTuplePreview.value = '';
    return;
  }
  try {
    const { data: version } = await apiClient.getTupleSetVersion(option.tupleSetId, option.version);
    const parsed = JSON.parse(version.contentString) as {
      head?: { vars?: string[] };
      results?: { bindings?: Array<Record<string, { type?: string; value?: string }>> };
    };
    const columns = version.tupleColumns?.length ? version.tupleColumns : parsed.head?.vars ?? [];
    savedTuplePreview.value = bindingsToTupleRows(columns, parsed.results?.bindings ?? []);
  } catch (error) {
    console.warn('[RuleSetWorkArea] Failed to read the selected tuple set:', error);
    savedTuplePreview.value = '';
  }
}

async function loadSavedDataPreview() {
  const option = dataGraphOptions.value.find((entry) => entry.versionId === dataGraphVersionId.value);
  if (!option) {
    savedDataPreview.value = '';
    return;
  }
  try {
    const { data: version } = await apiClient.getDataGraphVersion(option.graphId, option.version);
    savedDataPreview.value = version.contentString ?? '';
    savedDataFormat.value = version.contentFormat || 'text/turtle';
  } catch (error) {
    console.warn('[RuleSetWorkArea] Failed to read the selected data graph:', error);
    savedDataPreview.value = '';
  }
}

watch([tupleSetVersionId, tupleSetOptions], () => { void loadSavedTuplePreview(); });
watch([dataGraphVersionId, dataGraphOptions], () => { void loadSavedDataPreview(); });

/** What the Run with strip says it is about to run against. */
const tuplesSummary = computed(() => {
  if (tupleSource.value === 'saved') {
    return tupleSetOptions.value.find((option) => option.versionId === tupleSetVersionId.value)?.name ?? '';
  }
  const rows = tupleSeeds.value.split('\n').filter((line) => line.trim()).length;
  return rows ? `${rows} ${rows === 1 ? 'row' : 'rows'} inline` : '';
});

/** What a run reads now, by name: the saved graph and its version, or inline data. */
function dataSourceLabel(): string | null {
  if (dataSource.value === 'saved') {
    const option = dataGraphOptions.value.find((entry) => entry.versionId === dataGraphVersionId.value);
    return option ? `${option.name} · v${option.version}` : null;
  }
  return dataGraphInline.value.trim() ? 'inline data' : null;
}

/** A data graph picked in the Inputs tab, kept for the next time this rule set opens. */
function pickDataGraph(versionId: string | null) {
  dataGraphVersionId.value = versionId;
  if (isScratch.value || !ruleSetIdValue.value) return;
  const graphId = dataGraphOptions.value.find((option) => option.versionId === versionId)?.graphId ?? null;
  setLastDataGraph(ruleSetIdValue.value, graphId);
}

const dataSummary = computed(() => {
  if (dataSource.value === 'saved') {
    return dataGraphOptions.value.find((option) => option.versionId === dataGraphVersionId.value)?.name ?? '';
  }
  return dataGraphInline.value.trim() ? 'inline' : '';
});

/**
 * The "with" clause of the run sentence.
 *
 * Both picks lead to the same place. A tuple set and a data graph are
 * documents, and a dropdown is not somewhere you read one — so pressing either
 * shows the Inputs tab, where the choice is actually made and the content is
 * visible while you make it.
 */
const runInputs = computed<RunBarPick[]>(() => [
  /*
   * The named-tuples pick is absent, not empty, on a build that withholds the
   * extension: an empty pick invites you to press it, and the Inputs tab it
   * leads to has no tuples block to show.
   */
  ...(ruleTuplesAllowed.value
    ? [{
      key: 'tuples',
      kind: 'tuples',
      value: tuplesSummary.value,
      empty: !tuplesSummary.value,
      icon: 'tuples',
      title: tuplesSummary.value
        ? `Named tuples: ${tuplesSummary.value} — open the Inputs tab to change them`
        : 'No named tuples — open the Inputs tab to choose or type some',
    } as RunBarPick]
    : []),
  {
    key: 'data',
    kind: 'data',
    value: dataSummary.value,
    empty: !dataSummary.value,
    pending: !dataSummary.value && dataSource.value === 'saved' && !!dataGraphVersionId.value
      && dataGraphOptionsPending.value,
    icon: 'data',
    title: dataSummary.value
      ? `Data graph: ${dataSummary.value} — open the Inputs tab to change it`
      : 'No data graph — open the Inputs tab to choose or type one',
  },
]);

/**
 * Save inline tuple rows to the library as a TupleSet.
 *
 * The rows are positional SRL on this side and a SPARQL Results table on the
 * other; `lib/srlTupleRows.ts` states that mapping, including why a prefixed
 * name the document does not declare is a refusal rather than a guess.
 */
async function saveInlineTupleSet() {
  const content = tupleSeeds.value.trim();
  if (!content) return;
  const libraryId = isScratch.value ? activeLibraryId.value : (ruleSetLibraryId.value || activeLibraryId.value);
  if (!libraryId) {
    toast.error('Choose a library before saving a tuple set.');
    return;
  }

  savingTupleSet.value = true;
  try {
    const table = tupleRowsToTable(content, readProloguePrefixes(srlDocument.value));
    const name = `${ruleSetName.value.trim() || 'Rule set'} tuples`;
    const { data: set } = await apiClient.createTupleSet({ name, isPartOf: [libraryId] });
    const { data: version } = await apiClient.createTupleSetVersion(set.id, {
      contentString: table.tsv,
      sourceFormat: 'sparql-results-tsv',
    });
    tupleSeeds.value = '';
    tupleSetVersionId.value = version.id;
    tupleSource.value = 'saved';
    await loadTupleSetOptions();
    toast.success(`Saved “${name}” as a tuple set`);
  } catch (error) {
    // A TupleRowError is the author's to fix, so it is said plainly rather than
    // wrapped in "failed to save": nothing went wrong with the request.
    const message = error instanceof TupleRowError || error instanceof Error
      ? error.message
      : 'Failed to save the tuple set';
    toast.error(message);
  } finally {
    savingTupleSet.value = false;
  }
}

/**
 * Save this rule set with these inputs as a Test.
 *
 * A rule set plus its inputs *is* a test — that is what the Test entity already
 * models — so promotion is one explicit button and nothing else writes to
 * Tests. The expectation is left empty, which is a smoke test in the model
 * already: it asserts the run completes and converges, and the author fills in
 * what it should produce when they know.
 *
 * Only a saved rule set can be a subject: a test names its subject, and a
 * scratch document has no name to be given.
 */
const testDisabledReason = computed(() => {
  if (isScratch.value || !ruleSetIdValue.value) {
    return 'Save this rule set first — a test names a saved subject.';
  }
  if (dataSource.value === 'inline' && dataGraphInline.value.trim()) {
    return 'Save the inline data graph first — a test names a saved data graph version.';
  }
  return null;
});

async function saveAsTest() {
  if (testDisabledReason.value) return;
  const libraryId = ruleSetLibraryId.value || activeLibraryId.value;
  if (!libraryId) {
    toast.error('Choose a library first.');
    return;
  }

  savingTest.value = true;
  try {
    // No `tags`: the button has no form to ask on, so the new test takes the
    // server's default — the rule set's own tags, copied.
    const { data: created } = await apiClient.createTest({
      name: `${ruleSetName.value.trim() || 'Rule set'} — inputs`,
      subject: ruleSetIdValue.value!,
      subjectKind: 'ruleSet',
      isPartOf: [libraryId],
    });
    await apiClient.createTestVersion(created.id, {
      expectationKind: 'smoke',
      subjectVersion: selectedVersionId.value,
      backend: null,
      cases: [{
        name: null,
        expected: null,
        expectedFormat: null,
        ordered: null,
        argumentSetVersion: null,
        dataGraphVersion: dataSource.value === 'saved' ? dataGraphVersionId.value : null,
        tupleSeeds: tupleSeedsForRun(),
      }],
    });
    toast.success('Saved as a test — add an expectation when you know what it should produce');
    emit('open-test', created.id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to save as a test');
  } finally {
    savingTest.value = false;
  }
}

/* ------------------------------------------------------------------ *
 * Create a benchmark from the recipe
 *
 * The pair this screen has been missing (#247). A rule set is a benchmark
 * subject with two multiplying axes and no store axis: the selected tuple set
 * goes on `inputs`, the selected data graph on `dataGraphs`, and the spec
 * carries no backends at all — the API refuses them for this kind rather than
 * ignoring them.
 *
 * Both axes name the **entity**, not the version on screen. That is the same
 * float an argument set gets on a query benchmark: a plan names a library
 * object and the run records which version it resolved to, so re-running the
 * benchmark next month measures the graph as it is then. A test pins, because a
 * test asserts a result; a benchmark measures a moving library on purpose.
 * ------------------------------------------------------------------ */

/**
 * Whether the on-screen tuple selection can be named in a plan.
 *
 * Inline rows cannot: a benchmark axis holds a `TupleSet` IRI and there is
 * nothing in the library to point at.
 */
const inlineSeedsWouldBeLost = computed(() => {
  if (!tuplesEnabled.value || tupleSource.value === 'saved') return false;
  return tupleSeeds.value.trim() !== '';
});

const benchmarkDisabledReason = computed(() => {
  if (isScratch.value || !ruleSetIdValue.value) {
    return 'Save this rule set first — a benchmark names a saved subject.';
  }
  if (!selectedVersionId.value) {
    return 'Save a version first — a benchmark names one.';
  }
  if (dataSource.value === 'inline' && dataGraphInline.value.trim()) {
    return 'Save the inline data graph first — a benchmark’s graph axis names a saved data graph.';
  }
  if (inlineSeedsWouldBeLost.value) {
    return 'Save the inline rows as a tuple set first — a benchmark’s tabular axis names a saved tuple set, '
      + 'and running the version’s stored seeds instead would measure something else.';
  }
  return null;
});

function createFromRecipe(target: CreateTarget) {
  if (target === 'test') return saveAsTest();
  return saveAsBenchmark();
}

async function saveAsBenchmark() {
  if (benchmarkDisabledReason.value || savingBenchmark.value) return;

  const tupleSetId = tupleSource.value === 'saved'
    ? tupleSetOptions.value.find((option) => option.versionId === tupleSetVersionId.value)?.tupleSetId ?? null
    : null;
  const dataGraphId = dataSource.value === 'saved'
    ? dataGraphOptions.value.find((option) => option.versionId === dataGraphVersionId.value)?.graphId ?? null
    : null;

  savingBenchmark.value = true;
  try {
    const experiment = await benchmarksStore.createExperiment({
      name: `${ruleSetName.value.trim() || 'Rule set'} — inputs`,
      description: null,
      status: 'Active',
      // The experiment lives with the rule set it measures.
      isPartOf: (ruleSetLibraryId.value || activeLibraryId.value)!,
    });
    await benchmarksStore.createVersion(experiment.id, {
      subjectSpecs: [{
        subject: selectedVersionId.value!,
        // No `backends` key at all rather than an empty list: the store axis is
        // collapsed for a rule set, and the API refuses a spec that names one.
        inputs: [tupleSetId ?? NO_ARGUMENTS_IRI],
        ...(dataGraphId ? { dataGraphs: [dataGraphId] } : {}),
      }],
      ...emptySettings(),
    });
    toast.success('Created a benchmark from this recipe — press Run on it to collect timings');
    emit('open-benchmark', experiment.id);
  } catch (error) {
    console.error('[RuleSetWorkArea] Failed to create a benchmark:', error);
    toast.error(error instanceof Error ? error.message : 'Failed to create a benchmark');
  } finally {
    savingBenchmark.value = false;
  }
}

/**
 * Save inline data to the library as a DataGraph.
 *
 * Inline content is scratch, and the Inputs tab is where someone looks at it
 * long enough to want it kept. Saving swaps the selection over to the version
 * that was just written, so the next run is reproducible and the same bytes are
 * not held in two places.
 */
async function saveInlineDataGraph() {
  const content = dataGraphInline.value.trim();
  if (!content) return;
  const libraryId = isScratch.value ? activeLibraryId.value : (ruleSetLibraryId.value || activeLibraryId.value);
  if (!libraryId) {
    toast.error('Choose a library before saving a data graph.');
    return;
  }

  savingDataGraph.value = true;
  try {
    const name = (ruleSetName.value.trim() || 'Data graph') + ' data';
    // `request` returns the envelope (etag, last-modified); the entity is `.data`.
    const { data: graph } = await apiClient.createDataGraph({ name, isPartOf: [libraryId] });
    const { data: version } = await apiClient.createDataGraphVersion(graph.id, {
      contentString: content,
      contentFormat: dataGraphInlineFormat.value,
    });
    dataGraphInline.value = '';
    dataGraphVersionId.value = version.id;
    dataSource.value = 'saved';
    if (!isScratch.value) setLastDataGraph(ruleSetIdValue.value, graph.id);
    await loadDataGraphOptions();
    toast.success(`Saved “${name}” as a data graph`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save the data graph';
    toast.error(message);
  } finally {
    savingDataGraph.value = false;
  }
}

// The rule set itself is loaded by the immediate watcher on `ruleSetId`.
onMounted(() => {
  void loadDataGraphOptions();
  void loadTupleSetOptions();
});

// The list is library-scoped, so it follows the library the way every other
// library-scoped list does.
watch([activeLibraryId, ruleSetLibraryId], () => {
  void loadDataGraphOptions();
  void loadTupleSetOptions();
});

// A scratch document's "saved locally" line reads from the scratch record; a
// saved one's from its draft. One footer, two sources, same meaning.
watch(scratchSavedAt, (value) => {
  if (isScratch.value) locallySavedAt.value = value;
});
</script>

<style scoped>
.ruleset-work-area {
  position: relative;
  display: flex;
  height: 100%;
  background: var(--surface-raised);
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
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

/* Disable the transition while actively resizing, for immediate feedback. */
.left-panel.resizing {
  transition: none;
}

.right-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 48px;
  background: var(--surface);
  border-left: 1px solid var(--border-default);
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

</style>
