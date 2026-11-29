<template>
  <section
    v-if="hasContent || hasFull"
    class="code-peek"
    :class="{ open: isExpanded }"
    :data-testid="testId"
  >
    <!--
      The toggle and Copy are siblings in one bar: a button cannot hold
      another button. Copy takes `content`, the whole document, prologue
      included, whatever the peek shows.
    -->
    <div class="peek-bar">
      <button
        type="button"
        class="peek-head"
        :aria-expanded="isExpanded"
        :data-testid="testId ? `${testId}-toggle` : undefined"
        :title="isExpanded ? 'Collapse' : 'Expand to the whole document'"
        :disabled="forcedOpen"
        @click="expanded = !isExpanded"
      >
        <ChevronDown v-if="isExpanded" :size="13" class="peek-chevron" />
        <ChevronRight v-else :size="13" class="peek-chevron" />
        <span class="peek-label">{{ label }}</span>
        <span v-if="meta" class="peek-meta">· {{ meta }}</span>
        <span class="peek-spacer" />
        <span class="peek-meta" :data-testid="testId ? `${testId}-state` : undefined">{{ stateNote }}</span>
      </button>
      <CopyButton
        v-if="hasContent"
        class="peek-copy"
        size="sm"
        :text="content"
        :subject="label.toLowerCase()"
        :testid="testId ? `${testId}-copy` : undefined"
      />
    </div>

    <!--
      Collapsed and expanded are two editors rather than one that changes
      height, because they are showing two different documents: the peek has
      the prologue stripped and the full view does not. Swapping the text under
      one editor would make "expand" look like an edit.
    -->
    <div
      v-if="!isExpanded"
      ref="bodyEl"
      class="peek-body"
      role="button"
      tabindex="0"
      :aria-label="`Expand ${label}`"
      :style="{ maxHeight: collapsedHeight }"
      :data-testid="testId ? `${testId}-peek` : undefined"
      @click="expanded = true"
      @keydown.enter.prevent="expanded = true"
      @keydown.space.prevent="expanded = true"
    >
      <Codemirror
        :model-value="peekText"
        :extensions="peekExtensions"
        :style="{ width: '100%' }"
      />
      <!--
        The shade says one thing: the text carries on past the bottom edge. It
        is absent when it does not — including when the *only* thing held back
        is the prologue, which was cut off the top and cannot be pointed at by
        a fade at the bottom. That is the header's sentence to say.
      -->
      <div v-if="isClipped" class="peek-shade" aria-hidden="true"></div>
    </div>

    <div v-else-if="!hasFull" class="peek-full" :style="{ maxHeight: expandedHeight }">
      <Codemirror
        :model-value="content ?? ''"
        :extensions="fullExtensions"
        :style="{ width: '100%' }"
        @ready="(payload) => { fullView = payload.view; }"
      />
    </div>

    <!--
      An editable document's full view is its own editor. Hidden rather than
      unmounted while collapsed, so its selection and undo history survive.
    -->
    <div v-if="hasFull" v-show="isExpanded" class="peek-slot">
      <slot name="full" />
    </div>
  </section>
  <p v-else-if="empty" class="peek-meta peek-empty" :data-testid="testId">{{ empty }}</p>
</template>

<script setup lang="ts">
/**
 * A document you can glance at, and then read.
 *
 * Collapsed it is a few lines of syntax-highlighted code at a fixed height,
 * shaded out at the bottom, with the prologue removed; clicking anywhere on it
 * opens the whole thing. That combination is the point, and each part earns its
 * place:
 *
 * - **Fixed height.** A preview whose size depends on its content cannot be
 *   scanned past: a page of six inputs becomes six pages. Every peek is the
 *   same height, so the shape of the page is the same whatever is in it.
 * - **Prefixes hidden.** The first six lines of nearly every RDF or SPARQL
 *   document are `PREFIX` declarations that are the same in all of them. Given
 *   four lines to say what a document *is*, spending them on the prologue says
 *   nothing at all. They come back the moment it is expanded, because they are
 *   part of the document and a reader who opened it wants it whole.
 * - **Shaded, not truncated.** A hard cut reads as the end of the text. The
 *   fade is the only honest rendering of "this continues" — and so it is drawn
 *   only when the text really does continue past the bottom edge, measured
 *   rather than guessed. What was cut off the *top* is said in words instead;
 *   a gradient at the bottom cannot point upwards.
 * - **Blank lines dropped.** The peek is a glance, not a rendering: the full
 *   document keeps its spacing and is one click away. Dense text puts more in
 *   the same six rows, and — the reason it is here — it keeps the clip landing
 *   on ink. A fade over a blank line says "the document ends here", which is
 *   the opposite of what a fade is for.
 * - **A document that fits is shown whole.** Hiding the prologue is justified
 *   by scarcity, and a two-line document has none: hiding one of its two lines
 *   saves nothing and leaves the header hedging about a document it could have
 *   shown.
 *
 * Read-only by default. These are previews of things that live elsewhere —
 * a data graph version, a pinned rule set — and offering an edit that cannot
 * land is worse than offering none. A document that *is* edited here, such as
 * a test's expectation, passes its editor in the `full` slot: it collapses to
 * the same peek, and expands to that editor instead of a read-only view.
 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useSlots, watch } from 'vue';
import { Codemirror } from 'vue-codemirror';
import { ChevronDown, ChevronRight } from '@lucide/vue';
import type { Extension } from '@codemirror/state';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers, type DecorationSet } from '@codemirror/view';
import { rdfSyntaxHighlighting } from '@/lib/codemirrorHighlight';
import { languageExtensionsFor } from '@/lib/codeLanguage';
import CopyButton from './CopyButton.vue';

const props = withDefaults(
  defineProps<{
    label: string;
    /** The document. Nothing renders when it is empty. */
    content?: string | null;
    /** The media type, which decides the highlighting. */
    contentType?: string | null;
    /** Version, size, format — whatever names *which* document this is. */
    meta?: string;
    /** Shown in place of the peek when there is no content at all. */
    empty?: string;
    testId?: string;
    /** How many lines the collapsed peek shows. */
    collapsedLines?: number;
    /** Where the expanded view starts scrolling instead of growing. */
    expandedHeight?: string;
    /** Opens expanded — for the one document on a page that is the subject. */
    defaultExpanded?: boolean;
    /** Holds the full view open, e.g. while its editor is popped out. */
    open?: boolean;
  }>(),
  {
    content: '',
    contentType: 'text/turtle',
    meta: '',
    empty: '',
    testId: undefined,
    collapsedLines: 6,
    expandedHeight: '420px',
    defaultExpanded: false,
    open: false,
  },
);

const slots = useSlots();
const hasFull = computed(() => Boolean(slots.full));

const expanded = ref(props.defaultExpanded);

const hasContent = computed(() => (props.content ?? '').trim().length > 0);

/*
 * An empty editable document has nothing to peek at, and a collapsed box over
 * nothing hides the field it needs typing into — so it stays open.
 */
const forcedOpen = computed(() => props.open || (hasFull.value && !hasContent.value));

const isExpanded = computed(() => expanded.value || forcedOpen.value);

const lines = computed(() => (props.content ?? '').replace(/\s+$/, '').split('\n'));

/**
 * A prologue line: Turtle's `@prefix`/`@base` and SPARQL's `PREFIX`/`BASE`.
 *
 * Matched at the start of the line and case-insensitively, because SPARQL's
 * keywords are and Turtle's directives are not, and both turn up in SRL.
 */
const PROLOGUE = /^\s*(?:@?prefix\b|@?base\b)/i;

const isProloguePart = (line: string) => PROLOGUE.test(line);

const prologueCount = computed(() => lines.value.filter(isProloguePart).length);

/** The document as it stands fits the collapsed box, so there is nothing to spend. */
const fitsWhole = computed(() => lines.value.length <= props.collapsedLines);

/** The lines that say something: the prologue gone, and the blanks with it. */
const bodyLines = computed(() => lines.value.filter((line) => !isProloguePart(line) && line.trim()));

/*
 * When the peek is the document itself rather than a reduction of it.
 *
 * Either it fits — see above — or it is *nothing but* prologue, where peeking
 * at a blank box would read as a preview that failed to load, and the honest
 * answer to "what does this say" is that it says only this.
 */
const showsWhole = computed(() => fitsWhole.value || bodyLines.value.length === 0);

const peekText = computed(() => (showsWhole.value ? lines.value.join('\n') : bodyLines.value.join('\n')));

/** How many prologue lines the peek is actually holding back — see `showsWhole`. */
const hiddenPrologue = computed(() => (showsWhole.value ? 0 : prologueCount.value));

const collapsedHeight = computed(() => `calc(${props.collapsedLines} * var(--peek-line-height))`);

/** Lines past the bottom edge, before wrapping is taken into account. */
const hiddenLines = computed(() => Math.max(0, peekText.value.split('\n').length - props.collapsedLines));

/*
 * Whether the body overflows the box it is in, measured.
 *
 * Counting lines is an approximation of this and a poor one: `lineWrapping` is
 * on, so three long rules can fill six rows while `split('\n')` says three, and
 * the same document stops overflowing when the pane gets wider. The observer
 * sees the pane resize, the wrap change and the font arriving late; the count
 * sees none of them. The two are unioned rather than one replacing the other,
 * because a count is available before layout is (and in a DOM without
 * `ResizeObserver`, which is where the specs run).
 */
const bodyEl = ref<HTMLElement | null>(null);
const overflows = ref(false);

function measure() {
  const el = bodyEl.value;
  // A hair of tolerance: sub-pixel line heights make an exact comparison
  // report an overflow of a third of a pixel as content below the fold.
  overflows.value = el ? el.scrollHeight - el.clientHeight > 1 : false;
}

let observer: ResizeObserver | null = null;

function observe() {
  observer?.disconnect();
  observer = null;
  const el = bodyEl.value;
  if (!el || typeof ResizeObserver === 'undefined') return measure();
  observer = new ResizeObserver(measure);
  // The box for its width, and the editor inside it for its height: the box is
  // height-clamped, so it never resizes when the text grows.
  observer.observe(el);
  if (el.firstElementChild) observer.observe(el.firstElementChild);
  measure();
}

watch(
  [() => peekText.value, () => props.collapsedLines, isExpanded],
  () => nextTick(observe),
  { immediate: true, flush: 'post' },
);

onBeforeUnmount(() => observer?.disconnect());

/** Whether the text carries on past the bottom edge. The shade, and only the shade. */
const isClipped = computed(() => !isExpanded.value && (hiddenLines.value > 0 || overflows.value));

/*
 * The header says what the shade cannot: how much, and that some of it came off
 * the top. Said in words, the fade is free to be a gradient rather than the
 * only carrier of the fact — which is what it was when a clip landing on a
 * blank line silently said "ends here" to a document with four rules left.
 */
const stateNote = computed(() => {
  if (isExpanded.value) return hasContent.value ? `${lines.value.length} lines` : '';
  const parts: string[] = [];
  if (hiddenPrologue.value > 0) {
    parts.push(`${hiddenPrologue.value} prefix${hiddenPrologue.value === 1 ? '' : 'es'} hidden`);
  }
  // Only when the count knows the answer: where the overflow is the wrap's
  // rather than the line count's, there is no honest number to give.
  if (hiddenLines.value > 0) {
    parts.push(`${hiddenLines.value} more line${hiddenLines.value === 1 ? '' : 's'}`);
  }
  if (parts.length === 0 && !isClipped.value) return '';
  parts.push('click to expand');
  return parts.join(' · ');
});

const language = computed(() => languageExtensionsFor(props.contentType));

const readOnly: Extension[] = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  rdfSyntaxHighlighting,
];

/*
 * No gutters and no scrolling in the peek.
 *
 * Line numbers are hidden rather than left off: `vue-codemirror` installs its
 * own default set of extensions before the ones given here, so `lineNumbers`
 * is present whether or not it is asked for. It has to go — numbers taken from
 * a document whose prologue has been removed count the wrong lines, and would
 * have a reader looking for line 1 of a file that starts at line 4. A
 * scrollbar goes for a plainer reason: it invites scrolling a preview instead
 * of opening it.
 */
const peekExtensions = computed<Extension[]>(() => [
  ...language.value,
  ...readOnly,
  EditorView.lineWrapping,
  EditorView.theme({
    '&': { backgroundColor: 'transparent' },
    '.cm-gutters': { display: 'none' },
    // A read-only preview has no cursor, so an "active line" band is a
    // highlight over a line nobody picked.
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-scroller': { overflow: 'hidden' },
    '.cm-content': { cursor: 'pointer', padding: '0' },
    '.cm-line': { padding: '0 var(--space-3)' },
  }),
]);

/*
 * One marked line in the full view, set by `goToLine`: a band over the line a
 * reader asked to see, such as where a query declares a variable.
 */
const markLine = StateEffect.define<number | null>();
const markedLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(markLine)) continue;
      if (effect.value === null) return Decoration.none;
      const line = transaction.state.doc.line(effect.value);
      return Decoration.set([Decoration.line({ class: 'cm-peek-marked' }).range(line.from)]);
    }
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const fullView = shallowRef<EditorView | null>(null);

/** Open the full view, then mark a 1-based line and scroll it into view. */
async function goToLine(line: number) {
  expanded.value = true;
  await nextTick();
  for (let tries = 0; !fullView.value && tries < 10; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  const view = fullView.value;
  if (!view || line < 1 || line > view.state.doc.lines) return;
  const position = view.state.doc.line(line).from;
  view.dispatch({ effects: [markLine.of(line), EditorView.scrollIntoView(position, { y: 'center' })] });
}

defineExpose({ goToLine });

const fullExtensions = computed<Extension[]>(() => [
  ...language.value,
  ...readOnly,
  markedLine,
  // Asked for explicitly rather than relied on from the defaults above: the
  // expanded view is the whole document, so its line numbers are the
  // document's and are worth having.
  lineNumbers(),
  EditorView.lineWrapping,
  EditorView.theme({
    '&': { backgroundColor: 'transparent' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-peek-marked': { backgroundColor: 'var(--action-surface)' },
  }),
]);
</script>

<style scoped>
.code-peek {
  /*
   * One CodeMirror line: `--text-code` at the editors' own 1.4 leading, so
   * `collapsedLines` counts the lines a reader will actually see rather than
   * an approximation of them.
   */
  --peek-line-height: calc(var(--text-code) * 1.4);

  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface);
  overflow: hidden;
}

.peek-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
}

.peek-copy {
  margin: 0 var(--space-2);
}

.peek-head {
  display: flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  border: 0;
  background: transparent;
  color: var(--ink-secondary);
  font-family: inherit;
  font-size: var(--text-micro);
  text-align: left;
  cursor: pointer;
}

.peek-head:hover {
  background: var(--surface-sunken);
}

.peek-chevron {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.peek-label {
  overflow: hidden;
  color: var(--ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.peek-meta {
  color: var(--ink-muted);
  font-size: var(--text-micro);
  white-space: nowrap;
}

.peek-spacer {
  flex: 1;
}

.peek-body {
  position: relative;
  flex-shrink: 0;
  overflow: hidden;
  cursor: pointer;
}

.peek-body:focus-visible {
  outline: 2px solid var(--action);
  outline-offset: -2px;
}

/*
 * The shade. Sized to a line and a half so it reads as the text fading out
 * rather than as a band drawn over it, and inert so the click lands on the
 * body underneath.
 */
.peek-shade {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: calc(1.5 * var(--peek-line-height));
  background: linear-gradient(to bottom, transparent, var(--surface));
  pointer-events: none;
}

.peek-full {
  overflow: auto;
}

/*
 * The editor the caller passes sizes itself. The slot passes on the height the
 * peek is given, so an editor with `flex: 1` fills it and scrolls inside it.
 */
.peek-slot {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.peek-head:disabled {
  cursor: default;
}

.peek-head:disabled:hover {
  background: var(--surface-subtle);
}

.peek-empty {
  margin: 0;
}

.code-peek :deep(.cm-editor) {
  background: transparent;
}

.code-peek :deep(.cm-focused) {
  outline: none;
}
</style>
