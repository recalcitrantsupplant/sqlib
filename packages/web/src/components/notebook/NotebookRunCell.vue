<template>
  <section class="cell" :data-testid="`notebook-cell-${cell.id}`">
    <div class="cell__gutter">
      <span class="cell__index">{{ index }}</span>
    </div>

    <div class="cell__card">
      <PanelHeader :title="targetName" :subtitle="target?.description ?? undefined" sunken>
        <template #icon>
          <Badge v-if="kindLabel" variant="secondary" class="head__kind">{{ kindLabel }}</Badge>
        </template>
        <template #actions>
          <span
            v-if="state.stale"
            class="chip chip--warning"
            :data-testid="`notebook-stale-${cell.id}`"
            title="An upstream value was rebound after this cell ran."
          >stale</span>
          <NuxtLink v-if="editorLink" :to="editorLink" class="head__link">
            <Pencil :size="11" /> Open in editor
          </NuxtLink>
          <!--
            One overflow menu rather than three words. Moving and removing a
            cell are rare beside running it, and three text buttons in the bar
            read as loudly as the query's own name.
          -->
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Cell actions"
                :data-testid="`notebook-menu-${cell.id}`"
              >
                <MoreHorizontal :size="13" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                v-if="index > 1"
                :data-testid="`notebook-run-up-to-${cell.id}`"
                @select="$emit('run-up-to')"
              >Run all cells up to here</DropdownMenuItem>
              <DropdownMenuItem @select="$emit('move', -1)">Move up</DropdownMenuItem>
              <DropdownMenuItem @select="$emit('move', 1)">Move down</DropdownMenuItem>
              <DropdownMenuItem
                :data-testid="`notebook-remove-${cell.id}`"
                @select="$emit('remove')"
              >Remove</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </PanelHeader>

      <!-- What the document itself gets wrong: a value read before it is bound. -->
      <p
        v-for="(problem, problemIndex) in problems"
        :key="problemIndex"
        class="notice notice--error"
        :data-testid="`notebook-problem-${cell.id}`"
      >
        {{ problem }}
      </p>

      <p v-if="state.warning" class="notice notice--warning" :data-testid="`notebook-warning-${cell.id}`">
        {{ state.warning }}
      </p>

      <LoadingRows v-if="!target && targetPending" :rows="2" />
      <p v-else-if="!target" class="notice notice--error" :data-testid="`notebook-missing-${cell.id}`">
        This cell names something this library no longer holds.
      </p>

      <template v-else>
        <!-- One row per parameter slot: where it comes from, and what that means. -->
        <div v-if="target.slots.length > 0" class="inputs">
          <template v-for="(vars, slotIndex) in target.slots" :key="slotIndex">
          <div class="input-row">
            <SectionLabel as="span">slot {{ slotIndex + 1 }}</SectionLabel>
            <span class="input-row__vars">{{ vars.map((name) => `?${name}`).join(' ') }}</span>

            <label class="visually-hidden" :for="`${cell.id}-slot-${slotIndex}`">
              Source for slot {{ slotIndex + 1 }}
            </label>
            <select
              :id="`${cell.id}-slot-${slotIndex}`"
              class="select"
              :data-testid="`notebook-slot-source-${cell.id}-${slotIndex}`"
              :value="sourceValue(slotIndex)"
              @change="onSourceChange(slotIndex, ($event.target as HTMLSelectElement).value)"
            >
              <option value="typed">Typed values</option>
              <option v-if="danglingSlotRef(slotIndex)" :value="`@${danglingSlotRef(slotIndex)}`">
                @{{ danglingSlotRef(slotIndex) }} — not bound above
              </option>
              <option v-for="option in rowValueOptions" :key="option.name" :value="`@${option.name}`">
                @{{ option.name }}
              </option>
            </select>

            <template v-if="wiredValue(slotIndex)">
              <InlineNote as="span" size="xs">{{ wiredValue(slotIndex)?.summary }} · by value</InlineNote>
              <label class="visually-hidden" :for="`${cell.id}-empty-${slotIndex}`">
                If that value is empty
              </label>
              <select
                :id="`${cell.id}-empty-${slotIndex}`"
                class="select"
                :value="emptyMode(slotIndex)"
                @change="onEmptyChange(slotIndex, ($event.target as HTMLSelectElement).value)"
              >
                <option value="skip">If empty, skip this cell</option>
                <option value="empty">If empty, run with no rows</option>
                <option value="stop">If empty, stop</option>
              </select>
            </template>
          </div>

          <!--
            Which column of the value fills which variable of the slot. Without
            this a chain hides that only the names it shares are passed on.
          -->
          <div
            v-if="wiredValue(slotIndex)"
            class="input-row input-row--mapping"
            :data-testid="`notebook-slot-mapping-${cell.id}-${slotIndex}`"
          >
            <template v-if="sourceColumns(slotIndex).length > 0">
              <span v-for="pairing in pairings(slotIndex)" :key="pairing.target" class="mapping">
                <code class="mapping__var">?{{ pairing.target }}</code>
                <span class="mapping__arrow" aria-hidden="true">←</span>
                <label class="visually-hidden" :for="`${cell.id}-col-${slotIndex}-${pairing.target}`">
                  Column of @{{ wiredValue(slotIndex)?.name }} that fills ?{{ pairing.target }}
                </label>
                <select
                  :id="`${cell.id}-col-${slotIndex}-${pairing.target}`"
                  class="select"
                  :data-testid="`notebook-slot-column-${cell.id}-${slotIndex}-${pairing.target}`"
                  :value="pairing.source ?? ''"
                  @change="onColumnChange(slotIndex, pairing.target, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="column in sourceColumns(slotIndex)" :key="column" :value="column">
                    @{{ wiredValue(slotIndex)?.name }}.?{{ column }}
                  </option>
                  <option value="">nothing (unbound)</option>
                </select>
              </span>
              <InlineNote
                v-if="unpassedColumns(slotIndex).length > 0"
                as="span"
                size="xs"
                :data-testid="`notebook-slot-unpassed-${cell.id}-${slotIndex}`"
              >
                not passed: {{ unpassedColumns(slotIndex).map((column) => `?${column}`).join(' ') }}
              </InlineNote>
              <button
                v-if="hasChosenColumns(slotIndex)"
                type="button"
                class="btn-compact"
                :data-testid="`notebook-slot-mapping-reset-${cell.id}-${slotIndex}`"
                @click="resetColumns(slotIndex)"
              >
                Match by name
              </button>
            </template>
            <InlineNote v-else as="span" size="xs">
              The columns of @{{ wiredValue(slotIndex)?.name }} are known after it runs.
            </InlineNote>
          </div>
          </template>
        </div>

        <!-- A rule set takes a graph rather than rows: its one input is G0. -->
        <div v-if="cell.kind === 'ruleset'" class="inputs">
          <div class="input-row">
            <SectionLabel as="span">base graph</SectionLabel>
            <label class="visually-hidden" :for="`${cell.id}-graph`">Base graph</label>
            <select
              :id="`${cell.id}-graph`"
              class="select"
              :data-testid="`notebook-graph-source-${cell.id}`"
              :value="graphSourceValue"
              @change="onGraphChange(($event.target as HTMLSelectElement).value)"
            >
              <option value="">None — the rule set's own DATA blocks</option>
              <option v-if="dangling(cell.kind === 'ruleset' && cell.inputGraph?.from === 'value' ? cell.inputGraph.ref : undefined)" :value="graphSourceValue">
                {{ graphSourceValue }} — not bound above
              </option>
              <option v-for="option in graphValueOptions" :key="option.name" :value="`@${option.name}`">
                @{{ option.name }}
              </option>
              <optgroup v-if="savedGraphChoices.length" label="Saved data graphs">
                <option v-for="graph in savedGraphChoices" :key="graph.id" :value="`dg:${graph.id}`">
                  {{ graph.name }}
                </option>
              </optgroup>
            </select>
            <InlineNote v-if="graphSourceSummary" as="span" size="xs">{{ graphSourceSummary }} · by value</InlineNote>
          </div>
        </div>

        <!--
          A query can run over graphs instead of a backend: the graphs are
          loaded into one ephemeral store, so two of them give their union.
          Offered once a graph value exists above, or a graph is already wired.
        -->
        <div v-if="cell.kind === 'query' && (queryGraphs.length > 0 || graphValueOptions.length > 0)" class="inputs">
          <div v-for="(graph, graphIndex) in queryGraphs" :key="graphIndex" class="input-row">
            <SectionLabel as="span">graph {{ graphIndex + 1 }}</SectionLabel>
            <label class="visually-hidden" :for="`${cell.id}-qgraph-${graphIndex}`">Graph {{ graphIndex + 1 }}</label>
            <select
              :id="`${cell.id}-qgraph-${graphIndex}`"
              class="select"
              :data-testid="`notebook-query-graph-${cell.id}-${graphIndex}`"
              :value="graph.from === 'value' ? `@${graph.ref}` : ''"
              @change="onQueryGraphChange(graphIndex, ($event.target as HTMLSelectElement).value)"
            >
              <option v-if="graph.from !== 'value'" value="">A saved data graph</option>
              <option v-if="graph.from === 'value' && dangling(graph.ref)" :value="`@${graph.ref}`">
                @{{ graph.ref }} — not bound above
              </option>
              <option v-for="option in graphValueOptions" :key="option.name" :value="`@${option.name}`">
                @{{ option.name }}
              </option>
            </select>
            <InlineNote v-if="queryGraphSummary(graph)" as="span" size="xs">{{ queryGraphSummary(graph) }} · by value</InlineNote>
            <Button
              size="sm"
              variant="ghost"
              :data-testid="`notebook-query-graph-remove-${cell.id}-${graphIndex}`"
              @click="removeQueryGraph(graphIndex)"
            >
              Remove
            </Button>
          </div>
          <div class="input-row">
            <Button
              v-if="graphValueOptions.length > 0"
              size="sm"
              variant="outline"
              :data-testid="`notebook-query-graph-add-${cell.id}`"
              @click="addQueryGraph"
            >
              Run over a graph
            </Button>
            <InlineNote v-if="queryGraphs.length > 0" as="span" size="xs">
              Runs over {{ queryGraphs.length === 1 ? 'this graph' : 'these graphs' }} alone, in an ephemeral store —
              not against a backend. Several graphs are merged into one.
            </InlineNote>
          </div>
        </div>

        <!-- The same builder the library page and the exported page use. -->
        <div v-if="showArgs" class="args">
          <sqlib-args ref="argsEl" @change="onArgsChange"></sqlib-args>
        </div>

        <!--
          What the cell will run. A notebook that shows a name and a Run button
          and never the query is asking for trust it has not earned — and the
          query is the thing a reader is being walked through. Eight lines,
          the rest one click away, the same CodePeek the library page uses.
        -->
        <!-- A rule set's text is its SRL, shown the way a query's SPARQL is. -->
        <div v-if="srl" class="query">
          <CodePeek
            label="Rules"
            :meta="ruleCountLabel"
            :content="srl"
            content-type="application/srl"
            :collapsed-lines="8"
            :test-id="`notebook-srl-${cell.id}`"
          />
        </div>

        <div v-if="target.queryString" class="query">
          <CodePeek
            label="Query"
            :content="target.queryString"
            content-type="application/sparql-query"
            :collapsed-lines="8"
            :test-id="`notebook-query-${cell.id}`"
          />
        </div>
      </template>

      <!--
        The same run sentence the query screen writes, minus its "with" clause:
        a notebook's arguments are the cell above it, so the inputs term would
        be naming something the reader can already see. What is left is the
        part a notebook could not say at all before — which store this runs
        against, and what it asks for back.
      -->
      <RunBar
        v-if="target"
        :running="state.status === 'running'"
        :run-disabled="!target"
        :run-label="state.stale ? 'Re-run' : 'Run'"
        :backend="backendChoice"
        :format="formatChoice"
        :create-targets="canWrite && value ? ['test'] : []"
        recipe-noun="arguments"
        @run="$emit('run')"
        @update:backend="$emit('update', { backend: $event } as Partial<RunCell>)"
        @update:format="$emit('update', { accept: $event } as Partial<RunCell>)"
        @create="$emit('save-as-test')"
      />

      <div class="outbar">
        <span class="outbar__status" :data-testid="`notebook-status-${cell.id}`">{{ statusLine }}</span>
        <span class="outbar__spacer"></span>
        <span class="outbar__label">out</span>
        <label class="visually-hidden" :for="`${cell.id}-out`">Value name</label>
        <input
          :id="`${cell.id}-out`"
          v-model="nameDraft"
          class="out-name"
          type="text"
          :aria-invalid="nameError ? 'true' : undefined"
          :aria-describedby="nameError ? `${cell.id}-out-error` : undefined"
          :data-testid="`notebook-out-${cell.id}`"
          @change="commitName"
          @keydown.escape="nameDraft = cell.out"
        />
        <span
          v-if="nameError"
          :id="`${cell.id}-out-error`"
          class="out-name__error"
          role="alert"
          :data-testid="`notebook-out-error-${cell.id}`"
        >{{ nameError }} Esc puts the old name back.</span>
        <span v-if="value" class="chip" :data-testid="`notebook-stats-${cell.id}`">{{ describeValue(value) }}</span>
        <Button
          v-if="value && value.type !== 'boolean'"
          size="sm"
          variant="outline"
          :data-testid="`notebook-save-${cell.id}`"
          @click="$emit('save')"
        >
          Save…
        </Button>
      </div>

      <p v-if="state.error" class="notice notice--error" :data-testid="`notebook-error-${cell.id}`">
        {{ state.error }}
      </p>
      <p v-else-if="state.status === 'skipped'" class="notice">
        Skipped — the value feeding it had no rows.
      </p>

      <div v-if="value?.type === 'rows'" class="result">
        <table class="result-table">
          <thead>
            <tr>
              <th v-for="column in value.columns" :key="column" scope="col">?{{ column }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rowIndex) in previewRows" :key="rowIndex">
              <td v-for="column in value.columns" :key="column">{{ cellText(row, column) }}</td>
            </tr>
          </tbody>
        </table>
        <p class="result__foot">
          {{ previewRows.length }} of {{ value.bindings.length }} rows shown
        </p>
      </div>

      <CodePeek
        v-else-if="value?.type === 'graph'"
        label="Graph"
        :content="graphShown.content"
        :content-type="graphShown.format"
        :collapsed-lines="6"
        :test-id="`notebook-graph-${cell.id}`"
      />

      <!-- A rule set's result rows: what each rule added, and removed where any did. -->
      <div v-if="ruleRows.length > 0" class="result result--rules" :data-testid="`notebook-rule-counts-${cell.id}`">
        <table class="result-table">
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col" class="result-table__num">Added</th>
              <th v-if="anyRuleDeleted" scope="col" class="result-table__num">Removed</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in ruleRows" :key="row.ruleVersionId">
              <td :title="row.ruleVersionId">{{ row.name }}</td>
              <td class="result-table__num">{{ row.inserted }}</td>
              <td v-if="anyRuleDeleted" class="result-table__num">{{ row.deleted }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p v-else-if="value?.type === 'boolean'" class="result__boolean">{{ value.answer }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { assignArgumentSets } from '@sparql-query-lib/runtime';
import { computed, ref, watch } from 'vue';
import { ClipboardCheck, MoreHorizontal, Pencil, Play } from '@lucide/vue';
import { Badge } from '../ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Button } from '../ui/button';
import CodePeek from '../shared/CodePeek.vue';
import RunBar from '../shared/RunBar.vue';
import InlineNote from '../shared/InlineNote.vue';
import PanelHeader from '../shared/PanelHeader.vue';
import SectionLabel from '../shared/SectionLabel.vue';
import { describeValue, slotPairings, type NotebookValue, type SparqlBindingRow } from '../../lib/notebookValues';
import { getAllMediaTypeOptions, getMediaTypeChoiceGroups } from '../../lib/mediaTypes';
import { QueryTypeIri } from '@sparql-query-lib/types';
import type { GraphSource, RunCell, SlotSource } from '../../lib/notebookFormat';
import type { CellRunState, NotebookTarget } from '../../composables/useNotebook';
import { useRuleSetSrl } from '../../composables/useRuleSetSrl';
import { nquadsAsTurtle, srlPrefixes } from '../../lib/ruleSetDisplay';
import LoadingRows from '../shared/LoadingRows.vue';

/**
 * One run cell: a reference to a library entity, its inputs, and what it bound.
 *
 * Every kind of run cell renders through this one component because they differ
 * in two lines — which badge, and whether the input is slots or a base graph —
 * and a component per kind would triple the runbar, the stat chip and the
 * result preview, which are the parts anyone actually looks at.
 *
 * The cell never edits the entity it names. Editing is a backlink, exactly as
 * the library page has it: that is what keeps a notebook safe to hand to
 * someone who cannot write to the library.
 */
const props = defineProps<{
  cell: RunCell;
  index: number;
  target: NotebookTarget | null;
  state: CellRunState;
  value: NotebookValue | null;
  /** Values bound above this cell, with a rendered summary for the chip. */
  valueOptions: Array<{ name: string; type: NotebookValue['type']; summary: string; columns?: string[] }>;
  /** The library's saved data graphs, offered as a rule set's base graph. */
  dataGraphOptions?: Array<{ id: string; name: string }>;
  /** Why a name cannot be this cell's value name, or null. */
  nameProblem?: (name: string) => string | null;
  /** What `validateNotebook` says is wrong with this cell. */
  problems?: string[];
  /** The library's queries, groups and rule sets have not answered yet, so a missing target is not known to be missing. */
  targetPending?: boolean;
  /** Whether this reader may write to the library at all. */
  canWrite?: boolean;
  /** Stores this cell may run against, and which one the library defaults to. */
  backendOptions?: Array<{ value: string; label: string }>;
  defaultBackend?: string | null;
  backendsLoading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'run'): void;
  (e: 'remove'): void;
  (e: 'run-up-to'): void;
  (e: 'move', delta: -1 | 1): void;
  (e: 'rename', name: string): void;
  (e: 'update', patch: Partial<RunCell>): void;
  (e: 'save'): void;
  (e: 'save-as-test'): void;
}>();

interface ArgsElement extends HTMLElement {
  signature: { inputs: string[][]; limits?: string[]; offsets?: string[] };
  payload: unknown;
  valid: boolean;
}

const argsEl = ref<ArgsElement | null>(null);

/*
 * The value name as typed. It is applied only when it is usable; until then
 * the box keeps what was typed and says why, rather than reverting silently.
 */
const nameDraft = ref(props.cell.out);
watch(() => props.cell.out, (out) => { nameDraft.value = out; });
const nameError = computed(() => {
  const name = nameDraft.value.trim();
  return name === props.cell.out ? null : props.nameProblem?.(name) ?? null;
});

function commitName() {
  const name = nameDraft.value.trim();
  if (name === props.cell.out || nameError.value) return;
  emit('rename', name);
}

const KIND_LABELS: Record<string, string> = {
  BINDINGS: 'SELECT',
  BOOLEAN: 'ASK',
  GRAPH: 'CONSTRUCT',
  UPDATE: 'UPDATE',
};

const kindLabel = computed(() => {
  if (!props.target) return props.targetPending ? '' : 'MISSING';
  if (props.target.kind === 'ruleset') return 'RULE SET';
  if (props.target.kind === 'group') return 'GROUP';
  return KIND_LABELS[props.target.resultKind] ?? props.target.resultKind;
});

const targetName = computed(() => props.target?.name ?? props.cell.label ?? 'Unknown');

/**
 * The link out to the editor.
 *
 * The entity's *own* query parameter, not a generic `item`: the screen reads
 * `?query=`, `?queryGroup=` and `?ruleSet=` to open something, and `item` is
 * not among them. Linking with it set the section and selected nothing, so the
 * link went to the right screen and the wrong place — inherited from the page
 * this one replaced, where it was just as broken.
 */
const EDITOR_PARAM = { query: 'query', group: 'queryGroup', ruleset: 'ruleSet' } as const;
const EDITOR_SECTION = { query: 'queries', group: 'queryGroups', ruleset: 'rules' } as const;

const editorLink = computed(() => {
  if (!props.target) return null;
  return {
    path: '/',
    query: {
      section: EDITOR_SECTION[props.target.kind],
      [EDITOR_PARAM[props.target.kind]]: props.target.id,
    },
  };
});

const slots = computed<SlotSource[]>(() =>
  props.cell.kind === 'ruleset' ? [] : (props.cell.slots ?? []),
);

/** Only rows can fill a parameter slot; a graph has nowhere to go in a VALUES block. */
/**
 * A reference to a name no cell above binds: the cell moved above its source,
 * or the source was removed. Kept in the select so it does not read as blank.
 */
function dangling(ref: string | undefined): string | null {
  if (!ref) return null;
  return props.valueOptions.some((option) => option.name === ref) ? null : ref;
}

function danglingSlotRef(slotIndex: number): string | null {
  const slot = slots.value[slotIndex];
  return slot?.from === 'value' ? dangling(slot.ref) : null;
}

const rowValueOptions = computed(() => props.valueOptions.filter((option) => option.type === 'rows'));
const graphValueOptions = computed(() => props.valueOptions.filter((option) => option.type === 'graph'));

function sourceValue(index: number): string {
  const slot = slots.value[index];
  return slot?.from === 'value' ? `@${slot.ref}` : 'typed';
}

function wiredValue(index: number) {
  const slot = slots.value[index];
  if (slot?.from !== 'value') return null;
  return props.valueOptions.find((option) => option.name === slot.ref) ?? null;
}

function emptyMode(index: number): string {
  const slot = slots.value[index];
  return slot?.from === 'value' ? (slot.whenEmpty ?? 'skip') : 'skip';
}

function writeSlots(next: SlotSource[]) {
  emit('update', { slots: next } as Partial<RunCell>);
}

/** The columns of the value a slot reads: its own once run, the query's projection before. */
function sourceColumns(index: number): string[] {
  return wiredValue(index)?.columns ?? [];
}

function pairings(index: number) {
  const slot = slots.value[index];
  const vars = props.target?.slots[index] ?? [];
  return slotPairings(sourceColumns(index), vars, slot?.from === 'value' ? slot.columns : undefined);
}

/** Columns of the value that no variable of the slot takes: they stop here. */
function unpassedColumns(index: number): string[] {
  const used = new Set(pairings(index).map((pairing) => pairing.source));
  return sourceColumns(index).filter((column) => !used.has(column));
}

function hasChosenColumns(index: number): boolean {
  const slot = slots.value[index];
  return slot?.from === 'value' && Object.keys(slot.columns ?? {}).length > 0;
}

/**
 * Pin one variable to a column, or to nothing. Every other variable keeps what
 * it shows now, chosen or not, so picking one never reshuffles the rest.
 */
function onColumnChange(index: number, target: string, column: string) {
  const slot = slots.value[index];
  if (slot?.from !== 'value') return;
  const columns: Record<string, string | null> = { ...(slot.columns ?? {}) };
  columns[target] = column === '' ? null : column;
  writeSlots(slotsWith(index, { ...slot, columns }));
}

function resetColumns(index: number) {
  const slot = slots.value[index];
  if (slot?.from !== 'value') return;
  const { columns: _dropped, ...rest } = slot;
  writeSlots(slotsWith(index, rest));
}

function slotsWith(index: number, slot: SlotSource | undefined): SlotSource[] {
  const width = props.target?.slots.length ?? slots.value.length;
  const next: SlotSource[] = [];
  for (let position = 0; position < width; position += 1) {
    const current = position === index ? slot : slots.value[position];
    next.push(current ?? { from: 'typed', bindings: [{}] });
  }
  return next;
}

function onSourceChange(index: number, selection: string) {
  if (selection === 'typed') {
    writeSlots(slotsWith(index, { from: 'typed', bindings: [{}] }));
    return;
  }
  writeSlots(slotsWith(index, { from: 'value', ref: selection.slice(1), whenEmpty: 'skip' }));
}

function onEmptyChange(index: number, mode: string) {
  const slot = slots.value[index];
  if (slot?.from !== 'value') return;
  writeSlots(slotsWith(index, { ...slot, whenEmpty: mode as 'skip' | 'empty' | 'stop' }));
}

const graphSourceValue = computed(() => {
  if (props.cell.kind !== 'ruleset') return '';
  const input = props.cell.inputGraph;
  if (input?.from === 'value') return `@${input.ref}`;
  if (input?.from === 'dataGraph') return `dg:${input.dataGraphId}`;
  return '';
});

/**
 * The saved graphs to offer. One the cell already names stays in the list
 * even while the list is loading or has lost it, so the select never blanks.
 */
const savedGraphChoices = computed(() => {
  const options = props.dataGraphOptions ?? [];
  const input = props.cell.kind === 'ruleset' ? props.cell.inputGraph : undefined;
  if (input?.from === 'dataGraph' && !options.some((graph) => graph.id === input.dataGraphId)) {
    return [...options, { id: input.dataGraphId, name: input.dataGraphId }];
  }
  return options;
});

const graphSourceSummary = computed(() => {
  if (props.cell.kind !== 'ruleset') return null;
  const input = props.cell.inputGraph;
  if (input?.from !== 'value') return null;
  return props.valueOptions.find((option) => option.name === input.ref)?.summary ?? null;
});

const queryGraphs = computed<GraphSource[]>(() => (props.cell.kind === 'query' ? props.cell.graphs ?? [] : []));

function writeQueryGraphs(graphs: GraphSource[]) {
  emit('update', { graphs: graphs.length ? graphs : undefined } as Partial<RunCell>);
}

function addQueryGraph() {
  const used = new Set(queryGraphs.value.flatMap((graph) => (graph.from === 'value' ? [graph.ref] : [])));
  const next = graphValueOptions.value.find((option) => !used.has(option.name)) ?? graphValueOptions.value[0];
  if (!next) return;
  writeQueryGraphs([...queryGraphs.value, { from: 'value', ref: next.name }]);
}

function removeQueryGraph(index: number) {
  writeQueryGraphs(queryGraphs.value.filter((_graph, at) => at !== index));
}

function onQueryGraphChange(index: number, selection: string) {
  if (!selection) return;
  writeQueryGraphs(queryGraphs.value.map((graph, at) => (at === index ? { from: 'value', ref: selection.slice(1) } : graph)));
}

function queryGraphSummary(graph: GraphSource): string | null {
  if (graph.from !== 'value') return null;
  return props.valueOptions.find((option) => option.name === graph.ref)?.summary ?? null;
}

function onGraphChange(selection: string) {
  const inputGraph = selection.startsWith('dg:')
    ? { from: 'dataGraph', dataGraphId: selection.slice(3) }
    : selection
      ? { from: 'value', ref: selection.slice(1) }
      : undefined;
  emit('update', { inputGraph } as Partial<RunCell>);
}

/** Which slots the builder is responsible for — the ones not fed by a value. */
const typedSlotIndices = computed(() =>
  (props.target?.slots ?? [])
    .map((_vars, index) => index)
    .filter((index) => slots.value[index]?.from !== 'value'),
);

const showArgs = computed(() => {
  if (!props.target || props.cell.kind === 'ruleset') return false;
  return (
    typedSlotIndices.value.length > 0 ||
    props.target.limitParameters.length > 0 ||
    props.target.offsetParameters.length > 0
  );
});

/*
 * The builder is told about the typed slots only. Showing it a slot that a
 * value fills would offer a second way to set the same input, and the two would
 * disagree the moment someone used both.
 *
 * Setting `signature` clears the builder's rows, so it is set only when the
 * signature itself changes (or another cell takes this component), never on
 * the cell edits the builder's own change events cause. Each time it is set,
 * the builder is loaded with what the cell holds, so a reloaded notebook shows
 * the typed values it runs with.
 */
const argsSignature = computed(() =>
  props.target
    ? {
        inputs: typedSlotIndices.value.map((index) => props.target!.slots[index] ?? []),
        limits: props.target.limitParameters,
        offsets: props.target.offsetParameters,
      }
    : null,
);
const argsKey = computed(() => `${props.cell.id}|${JSON.stringify(argsSignature.value)}`);

watch(
  [argsEl, argsKey],
  () => {
    const element = argsEl.value;
    const signature = argsSignature.value;
    if (!element || !signature) return;
    element.signature = signature;
    element.payload = savedArgsPayload();
  },
  { immediate: true },
);

/**
 * The cell's typed values, as the builder's payload. A slot whose only row is
 * empty is "no filter", which the form spells as a slot left out.
 */
function savedArgsPayload() {
  const target = props.target;
  const args = typedSlotIndices.value.flatMap((index) => {
    const slot = slots.value[index];
    const vars = target?.slots[index] ?? [];
    if (slot?.from !== 'typed') return [];
    const rows = slot.bindings.filter((row) => Object.keys(row).length > 0);
    return rows.length ? [{ head: { vars: [...vars] }, results: { bindings: rows } }] : [];
  });
  const cell = props.cell as { limits?: Record<string, number>; offsets?: Record<string, number> };
  return {
    arguments: args,
    ...(cell.limits && Object.keys(cell.limits).length ? { limits: { ...cell.limits } } : {}),
    ...(cell.offsets && Object.keys(cell.offsets).length ? { offsets: { ...cell.offsets } } : {}),
  };
}

function onArgsChange(event: Event) {
  const detail = (event as CustomEvent<{ payload: unknown; valid: boolean }>).detail;
  if (!detail || detail.payload === undefined) return;
  /*
   * A row being typed (an IRI not yet filled in) stays in the form, but is not
   * written to the cell: it would fail the run with a value nobody can see.
   */
  if (!detail.valid) return;
  const payload = detail.payload as {
    arguments?: Array<{ head?: { vars?: string[] }; results?: { bindings?: SparqlBindingRow[] } }>;
    limits?: Record<string, number>;
    offsets?: Record<string, number>;
  };

  /*
   * By variable, not position: the builder leaves a slot with no rows out of
   * its payload, so the nth argument need not be the nth typed slot. A slot it
   * left out reads as a single all-UNDEF row — "no filter", which is what an
   * omitted argument means.
   */
  const { slots: assigned } = assignArgumentSets(
    typedSlotIndices.value.map((index) => props.target?.slots[index] ?? []),
    payload.arguments ?? [],
  );
  const next = [...slots.value];
  typedSlotIndices.value.forEach((slotIndex, position) => {
    next[slotIndex] = {
      from: 'typed',
      bindings: assigned[position]?.results?.bindings ?? [{}],
    };
  });

  emit('update', {
    slots: next,
    ...(props.cell.kind === 'query'
      ? { limits: payload.limits ?? {}, offsets: payload.offsets ?? {} }
      : {}),
  } as Partial<RunCell>);
}

/**
 * The store and the format, as the run sentence's two choices.
 *
 * A rule set has neither: it runs in process over the graph it is handed, so
 * the sentence for one is Run and nothing else.
 */
/*
 * What the run asks for when the cell has not been told otherwise. The same
 * default the query screen opens on, so a query moved into a notebook comes
 * back in the format its author is used to reading.
 */
const DEFAULT_MEDIA_TYPE = 'application/sparql-results+json';

/** A CONSTRUCT has no results JSON; the server answers it in Turtle. */
function defaultMediaTypeFor(resultKind: string | null | undefined): string {
  return resultKind === 'GRAPH' ? 'text/turtle' : DEFAULT_MEDIA_TYPE;
}

/** The result shape, in the vocabulary the format groups are keyed by. */
const queryTypeForFormats = computed(() => {
  if (!props.target) return null;
  if (props.target.resultKind === 'GRAPH') return QueryTypeIri.construct;
  if (props.target.resultKind === 'BOOLEAN') return QueryTypeIri.ask;
  return QueryTypeIri.select;
});

const backendChoice = computed(() => {
  // A rule set runs in memory, and each node of a group names its own store
  // (the server refuses a backend for a group): neither has one to choose.
  if (!props.target || props.target.kind !== 'query') return null;
  // Graphs given, the server makes the store: there is no backend to choose.
  if (queryGraphs.value.length > 0) return null;
  return {
    value: (props.cell.kind === 'ruleset' ? null : props.cell.backend) ?? props.defaultBackend ?? '',
    options: props.backendOptions ?? [],
    loading: props.backendsLoading ?? false,
    title: 'The store this cell runs against',
  };
});

const formatChoice = computed(() => {
  if (!props.target || props.target.kind === 'ruleset') return null;
  const accept = props.cell.kind === 'ruleset' ? null : props.cell.accept;
  return {
    value: accept ?? defaultMediaTypeFor(props.target.resultKind),
    options: getAllMediaTypeOptions(),
    groups: getMediaTypeChoiceGroups(queryTypeForFormats.value),
    title: 'The format the results come back in',
  };
});

const statusLine = computed(() => {
  if (props.state.status === 'running') return 'running…';
  if (props.state.status === 'error') return 'failed';
  if (props.state.status === 'skipped') return 'skipped';
  if (props.state.status === 'ok') {
    const duration = props.state.durationMs === null ? '' : ` · ${props.state.durationMs} ms`;
    if (props.state.warning) return `stopped before converging${duration}`;
    const iterations = props.state.ruleRun?.iterations;
    if (iterations && !props.state.stale) {
      return `converged in ${iterations} iteration${iterations === 1 ? '' : 's'}${duration}`;
    }
    return props.state.stale ? `ran against an older input${duration}` : `ran${duration}`;
  }
  return 'not run yet';
});

/* A rule set cell shows its SRL at the version it runs. */
const { srl } = useRuleSetSrl(
  computed(() => (props.target?.kind === 'ruleset' ? props.target.id : null)),
  computed(() => (props.cell.kind === 'ruleset' ? props.cell.version ?? null : null)),
);

const ruleCountLabel = computed(() => {
  const count = [...(srl.value ?? '').matchAll(/^\s*RULE\b/gim)].length;
  return count > 0 ? `${count} rule${count === 1 ? '' : 's'}` : undefined;
});

/** A rule set's graph as Turtle with the rule set's prefixes; any other graph as it came. */
const graphShown = computed(() => {
  const value = props.value;
  if (value?.type !== 'graph') return { content: '', format: 'text/turtle' };
  if (props.cell.kind === 'ruleset' && (value.format === 'application/n-quads' || value.format === 'application/n-triples')) {
    const turtle = nquadsAsTurtle(value.content, srlPrefixes(srl.value ?? ''));
    if (turtle !== null) return { content: turtle, format: 'text/turtle' };
  }
  return { content: value.content, format: value.format };
});

const ruleRows = computed(() => (props.cell.kind === 'ruleset' ? props.state.ruleRun?.rules ?? [] : []));
const anyRuleDeleted = computed(() => ruleRows.value.some((row) => row.deleted > 0));

const previewRows = computed(() =>
  props.value?.type === 'rows' ? props.value.bindings.slice(0, 5) : [],
);

/** A SPARQL JSON term, as one line of table text. */
function cellText(row: Record<string, unknown>, column: string): string {
  const term = row[column] as { value?: unknown } | undefined;
  if (!term) return '';
  return String(term.value ?? '');
}
</script>

<style scoped>
.cell {
  display: flex;
  gap: var(--space-4);
}

.cell__gutter {
  width: var(--space-7);
  flex-shrink: 0;
  text-align: right;
  padding-top: var(--space-5);
}

.cell__index {
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

.cell__card {
  flex-grow: 1;
  min-width: 0;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
  background: var(--surface);
  overflow: hidden;
}


.head__kind {
  font-size: var(--text-micro);
}




.head__link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-micro);
}

/*
 * The cell's title is the entity's own name, and the app sets an entity's name
 * in the code face everywhere it is the subject rather than the prose — the
 * rule `StratificationPanel` follows for a rule's name. `:deep` because the
 * title belongs to <PanelHeader>; this is the form its guard names.
 */
.cell__card :deep(.panel-header__title) {
  font-family: var(--font-mono);
  font-size: var(--text-body-lg);
}


.query {
  padding: var(--space-4) var(--space-4) 0;
}

.inputs {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-4) 0;
}

.input-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.input-row--mapping {
  padding-left: var(--space-6);
}

.mapping {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.mapping__var {
  font-family: var(--font-mono);
  font-size: var(--text-body);
  color: var(--ink-secondary);
}

.mapping__arrow {
  color: var(--ink-muted);
}


.input-row__vars {
  font-family: var(--font-mono);
  font-size: var(--text-body);
  color: var(--ink-secondary);
}


.select {
  height: var(--control-h-sm);
  box-sizing: border-box;
  padding: 0 var(--space-2);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-size: var(--text-micro);
}

.args {
  padding: var(--space-4) var(--space-4) 0;
}

.outbar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  flex-wrap: wrap;
}

.outbar__status {
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

.outbar__spacer {
  flex-grow: 1;
}

.outbar__label {
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

/*
 * The value's name, as a field you can type in rather than a label.
 *
 * Tinted like the reference chips a downstream cell shows, because it is the
 * same name seen from the other end: this is where `@candidates` comes from.
 */
.out-name__error {
  font-size: var(--text-label);
  color: var(--danger-ink);
}

.out-name[aria-invalid='true'] { border-color: var(--danger-ink); }

.out-name {
  width: var(--grid-4);
  height: var(--control-h-sm);
  box-sizing: border-box;
  padding: 0 var(--space-2);
  border: 1px solid var(--action-border);
  border-radius: var(--radius-sm);
  background: var(--action-surface);
  color: var(--action-ink);
  font-family: var(--font-mono);
  font-size: var(--text-body);
  font-weight: var(--weight-semibold);
}

.chip {
  height: var(--control-h-sm);
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  font-size: var(--text-micro);
  color: var(--ink-secondary);
}

.chip--warning {
  border-color: var(--warning-border);
  background: var(--warning-surface);
  color: var(--warning-ink);
}

.notice {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-body);
  color: var(--ink-muted);
}

.notice--error {
  color: var(--danger-ink);
  background: var(--danger-surface);
}

.notice--warning {
  color: var(--warning-ink);
  background: var(--warning-surface);
}

.result {
  padding: 0 var(--space-4) var(--space-4);
}

.result-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-body);
}

.result-table th {
  text-align: left;
  font-weight: var(--weight-semibold);
  color: var(--ink-secondary);
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--border-subtle);
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
}

.result-table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.result--rules {
  padding-top: var(--space-3);
}

.result-table .result-table__num {
  width: 1%;
  white-space: nowrap;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.result__foot {
  margin: var(--space-2) 0 0;
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

.result__boolean {
  margin: 0;
  padding: 0 var(--space-4) var(--space-4);
  font-family: var(--font-mono);
  font-size: var(--text-body-lg);
}

/*
 * `<sqlib-args>` in the app's clothes.
 *
 * The element is light DOM precisely so each host can theme it: the exported
 * page injects the runtime's own ARGS_ELEMENT_STYLES, and the app dresses the
 * same class names in its tokens instead. Without this the element renders as
 * raw unstyled HTML — which is exactly what shipped, because every test
 * asserted on DOM text and none of them could see it.
 */
:deep(.sqlib-args__modes) {
  display: inline-flex;
  gap: 0;
  padding: var(--space-1);
  margin-bottom: var(--space-4);
  border: 1px solid var(--border-default);
  border-radius: var(--radius);
  background: var(--surface-subtle);
}

:deep(.sqlib-args__mode) {
  height: var(--control-h-sm, 24px);
  padding: 0 var(--space-4);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  font: inherit;
  font-size: var(--text-label);
  cursor: pointer;
}

:deep(.sqlib-args__mode[aria-pressed='true']) {
  background: var(--surface);
  color: var(--ink);
  font-weight: var(--weight-semibold);
  box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
}

:deep(.sqlib-args__slot) { margin-bottom: var(--space-4); }

:deep(.sqlib-args__slot-label) {
  margin-bottom: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

:deep(.sqlib-args__table) {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-label);
}

:deep(.sqlib-args__table th) {
  padding: 0 var(--space-3) var(--space-2);
  text-align: left;
  font-family: var(--font-mono);
  font-size: var(--text-micro);
  font-weight: var(--weight-semibold);
  color: var(--ink-muted);
}

:deep(.sqlib-args__table td) { padding: var(--space-1) var(--space-3); vertical-align: top; }

:deep(.sqlib-args__cell) {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

:deep(.sqlib-args__cell select),
:deep(.sqlib-args__cell input),
:deep(.sqlib-args__limit input) {
  height: var(--control-h-sm, 24px);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: inherit;
  font-family: var(--font-mono);
  font-size: var(--text-label);
}

:deep(.sqlib-args__cell input) { flex: 3 1 14rem; min-width: 8rem; }

/* Datatype and language qualify the value; they should not rival it for width. */
:deep(.sqlib-args__cell input[placeholder='datatype IRI']),
:deep(.sqlib-args__cell input[placeholder='lang']) { flex: 1 1 7rem; min-width: 4rem; }
:deep(.sqlib-args__cell input:focus),
:deep(.sqlib-args__limit input:focus) { border-color: var(--action); outline: none; }
:deep(.sqlib-args__cell input.sqlib-args__invalid) { border-color: var(--danger-ink); }

:deep(.sqlib-args__error) {
  flex-basis: 100%;
  color: var(--danger-ink);
  font-size: var(--text-micro);
}

:deep(.sqlib-args__row-actions) { white-space: nowrap; }

:deep(.sqlib-args__button) {
  height: var(--control-h-sm, 24px);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink-secondary);
  font: inherit;
  font-size: var(--text-label);
  cursor: pointer;
}

:deep(.sqlib-args__button:hover) { background: var(--surface-subtle); color: var(--ink); }

:deep(.sqlib-args__limits) {
  display: flex;
  gap: var(--space-4);
  flex-wrap: wrap;
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}

:deep(.sqlib-args__limit) {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-label);
  color: var(--ink-muted);
}

:deep(.sqlib-args__limit input) { width: 6rem; }

:deep(.sqlib-args__json) {
  width: 100%;
  min-height: 9rem;
  padding: var(--space-4);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  color: inherit;
  font-family: var(--font-mono);
  font-size: var(--text-label);
  resize: vertical;
}

:deep(.sqlib-args__note) {
  margin: var(--space-2) 0 0;
  font-size: var(--text-micro);
  color: var(--ink-muted);
}

:deep(.sqlib-args__note--warn) { color: var(--warning-ink, var(--ink-secondary)); }
:deep(.sqlib-args__empty) { font-size: var(--text-label); color: var(--ink-muted); }

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
