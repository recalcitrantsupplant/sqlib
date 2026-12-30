/**
 * Page tools and the screen report, scoped to the calling component.
 *
 * `usePageTools` declares tools for as long as the calling effect scope lives,
 * the same contract as `useCommand`: called from a work area's `setup`, the
 * tools go away when it unmounts.
 *
 * `useScreenReport` lets the open work area say what it shows. The global
 * `screen.get` tool reads the newest report, so an agent learns the open
 * record, its draft text and its last error in one call.
 */
import { getCurrentScope, onScopeDispose, shallowRef } from 'vue';
import { registerPageTool, type PageTool } from '../lib/webmcp/pageTools';

export function usePageTools(tools: PageTool[]): () => void {
  const disposers = tools.map((tool) => registerPageTool(tool as PageTool));
  const dispose = () => disposers.forEach((off) => off());
  if (getCurrentScope()) onScopeDispose(dispose);
  return dispose;
}

/** What a work area reports. Every field is optional. */
export interface ScreenReport {
  /** The kind of record open: `query`, `queryGroup`, `ruleSet`, ... */
  kind: string;
  id?: string | null;
  name?: string | null;
  /** `scratch`, `draft` or `saved`. */
  state?: string | null;
  version?: number | null;
  /** The text in the editor, for areas that have one. */
  text?: string | null;
  lastError?: string | null;
  /** Anything else the area wants an agent to read. */
  [key: string]: unknown;
}

type Reporter = () => ScreenReport;

const reporters = shallowRef<Reporter[]>([]);

export function registerScreenReport(reporter: Reporter): () => void {
  reporters.value = [...reporters.value, reporter];
  return () => {
    reporters.value = reporters.value.filter((entry) => entry !== reporter);
  };
}

export function useScreenReport(reporter: Reporter): () => void {
  const dispose = registerScreenReport(reporter);
  if (getCurrentScope()) onScopeDispose(dispose);
  return dispose;
}

/** The newest report, or null when no work area reports. */
export function currentScreenReport(): ScreenReport | null {
  const latest = reporters.value[reporters.value.length - 1];
  if (!latest) return null;
  try {
    return latest();
  } catch (error) {
    console.error('[webmcp] a screen report threw', error);
    return null;
  }
}

/** Test seam. */
export function resetScreenReportsForTest(): void {
  reporters.value = [];
}
