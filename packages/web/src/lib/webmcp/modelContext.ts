/**
 * The browser's WebMCP object, when it has one.
 *
 * The draft of 24 November 2026 puts it on `document.modelContext`
 * (https://webmachinelearning.github.io/webmcp/). Chrome builds before 150 put
 * it on `navigator.modelContext`, and their `registerTool` returned an object
 * with `unregister()`. Both shapes are accepted here, so the page works in the
 * Chrome origin trial and in the ChatGPT desktop browser.
 */

export interface ModelContextToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  untrustedContentHint?: boolean;
}

/** The tool dictionary that `registerTool` takes. */
export interface ModelContextTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  annotations?: ModelContextToolAnnotations;
  execute: (input: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<unknown>;
}

export interface ModelContextLike {
  registerTool(tool: ModelContextTool, options?: { signal?: AbortSignal }): unknown;
}

function usable(candidate: unknown): candidate is ModelContextLike {
  return typeof candidate === 'object'
    && candidate !== null
    && typeof (candidate as { registerTool?: unknown }).registerTool === 'function';
}

/** `document.modelContext`, else `navigator.modelContext`, else null. */
export function findModelContext(): ModelContextLike | null {
  if (typeof document !== 'undefined') {
    const fromDocument = (document as unknown as { modelContext?: unknown }).modelContext;
    if (usable(fromDocument)) return fromDocument;
  }
  if (typeof navigator !== 'undefined') {
    const fromNavigator = (navigator as unknown as { modelContext?: unknown }).modelContext;
    if (usable(fromNavigator)) return fromNavigator;
  }
  return null;
}

/**
 * Register one tool and return the function that removes it.
 *
 * The draft removes a tool when the signal passed at registration aborts. An
 * older build returns `{ unregister }` from `registerTool`, or a promise of
 * one, and ignores the signal; that is called too.
 */
export function registerWithModelContext(context: ModelContextLike, tool: ModelContextTool): () => void {
  const controller = new AbortController();
  let unregister: (() => void) | null = null;
  let removed = false;

  const keep = (handle: unknown) => {
    const candidate = (handle as { unregister?: unknown } | null | undefined)?.unregister;
    if (typeof candidate !== 'function') return;
    const call = () => (candidate as () => void).call(handle);
    if (removed) call();
    else unregister = call;
  };

  try {
    const handle = context.registerTool(tool, { signal: controller.signal });
    if (handle && typeof (handle as Promise<unknown>).then === 'function') {
      (handle as Promise<unknown>).then(keep, (error: unknown) => {
        console.error(`[webmcp] '${tool.name}' was not registered`, error);
      });
    } else {
      keep(handle);
    }
  } catch (error) {
    console.error(`[webmcp] '${tool.name}' was not registered`, error);
  }

  return () => {
    if (removed) return;
    removed = true;
    controller.abort();
    try {
      unregister?.();
    } catch {
      // Already gone on the browser side.
    }
  };
}
