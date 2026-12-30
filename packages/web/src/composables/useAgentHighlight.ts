/**
 * Where an agent is acting on the screen, for the overlay in
 * `components/AgentHighlight.vue`.
 *
 * A page tool calls `pointAt` before it changes anything. When the highlight
 * is on, the target scrolls into view, the overlay rings it with the tool's
 * title, and the call waits `PACE_MS` so a person can follow. When it is off,
 * `pointAt` returns at once and the tool runs at full speed.
 *
 * `activity` names the tool that is running. The overlay shows it in a pill
 * whether or not the ring is on, so a person always sees that an agent is at
 * work.
 *
 * Module state: there is one screen and one overlay.
 */
import { ref } from 'vue';

const STORAGE_KEY = 'sqlib.agentHighlight';

/** The wait between the ring and the change. */
export const PACE_MS = 400;
/** How long the ring stays after the tool finishes. */
export const LINGER_MS = 1500;

export interface HighlightMark {
  /** Increases with each mark, so the overlay restarts its animation. */
  key: number;
  selector: string;
  label: string;
}

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

const enabled = ref(readStored());
const mark = ref<HighlightMark | null>(null);
const activity = ref<string | null>(null);
let counter = 0;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
let running = 0;

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The first element for `selector` that has a size on screen. */
export function findTarget(selector: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let candidates: HTMLElement[];
  try {
    candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
  } catch {
    return null;
  }
  return candidates.find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }) ?? null;
}

function setEnabled(value: boolean) {
  enabled.value = value;
  if (!value) mark.value = null;
  try {
    localStorage.setItem(STORAGE_KEY, value ? 'on' : 'off');
  } catch {
    // The choice holds for this page load.
  }
}

/**
 * Ring `selector` and wait, when the highlight is on.
 *
 * Returns false when nothing matched, so a caller can still act on a target
 * that is not drawn (a collapsed panel, say).
 */
async function pointAt(selector: string, label: string): Promise<boolean> {
  if (!enabled.value) return false;
  const element = findTarget(selector);
  if (!element) return false;
  if (clearTimer) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  element.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  counter += 1;
  mark.value = { key: counter, selector, label };
  await sleep(PACE_MS);
  return true;
}

/** Start a tool's activity pill. The returned function ends it. */
function begin(label: string): () => void {
  running += 1;
  activity.value = label;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    running = Math.max(0, running - 1);
    if (running === 0) activity.value = null;
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      mark.value = null;
      clearTimer = null;
    }, LINGER_MS);
  };
}

/** Test seam: module state has to be clearable between specs. */
export function resetAgentHighlightForTest() {
  enabled.value = true;
  mark.value = null;
  activity.value = null;
  running = 0;
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = null;
}

export function useAgentHighlight() {
  return {
    enabled,
    mark,
    activity,
    setEnabled,
    toggle: () => setEnabled(!enabled.value),
    pointAt,
    begin,
  };
}
