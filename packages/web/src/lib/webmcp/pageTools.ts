/**
 * The page tools: what this page offers an agent through WebMCP.
 *
 * A tool is declared once, with a name, a JSON Schema for its input and an
 * `execute` that acts on the screen. Screens register their tools while they
 * are mounted (`usePageTools`), the same scoping the command registry uses, so
 * "Save the query" exists only while a query is open.
 *
 * The registry holds every declared tool. It hands them to the browser only
 * after `connectPageTools` runs, which the app does when the `webmcp` feature
 * flag is on and the browser has a model context. A tool declared before that
 * is registered at connection; one declared after is registered at once.
 *
 * Every call goes through `runTool`:
 *
 * 1. Check the input against the schema.
 * 2. Start the activity pill and ring the tool's target (`useAgentHighlight`).
 * 3. Run the tool.
 * 4. Return its result, or `{ error }` with a message the agent can act on.
 *
 * A failure is a result, so the agent reads the message. The draft maps a
 * rejected promise to a bare `OperationError`, which loses it.
 */
import { shallowRef, triggerRef } from 'vue';
import { useAgentHighlight } from '../../composables/useAgentHighlight';
import { validateInput, type JsonSchema } from './schema';
import {
  registerWithModelContext,
  type ModelContextLike,
  type ModelContextToolAnnotations,
} from './modelContext';

export interface PageTool<I extends Record<string, unknown> = Record<string, unknown>> {
  /** `area.verb`, in the catalogue's style. ASCII letters, digits, `.`, `_`, `-`. */
  name: string;
  /** The label the highlight and the agent's tool list show. */
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: ModelContextToolAnnotations;
  /** A CSS selector for the element the tool acts on, or null for none. */
  target?: (input: I) => string | null;
  execute: (input: I, context: { signal?: AbortSignal }) => unknown;
}

/** What a tool returns when it cannot do what was asked. */
export interface ToolError {
  error: string;
}

/** A failure the agent can fix, with the message it should read. */
export class PageToolError extends Error {}

export const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

interface Entry {
  tool: PageTool;
  remove: (() => void) | null;
}

const entries = shallowRef(new Map<string, Entry>());
let context: ModelContextLike | null = null;

function touch() {
  triggerRef(entries);
}

function describe(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'The tool failed';
}

/** Run a tool the way the browser would: check, highlight, act. */
export async function runTool(tool: PageTool, rawInput: unknown, signal?: AbortSignal): Promise<unknown> {
  const input = (rawInput ?? {}) as Record<string, unknown>;
  const problem = validateInput(tool.inputSchema, input);
  if (problem) return { error: problem } satisfies ToolError;

  const highlight = useAgentHighlight();
  const end = highlight.begin(tool.title);
  try {
    const selector = tool.target?.(input) ?? null;
    if (selector) await highlight.pointAt(selector, tool.title);
    const result = await tool.execute(input, { signal });
    return result === undefined ? { ok: true } : result;
  } catch (error) {
    if (!(error instanceof PageToolError)) console.error(`[webmcp] '${tool.name}' failed`, error);
    return { error: describe(error) } satisfies ToolError;
  } finally {
    end();
  }
}

function publish(entry: Entry) {
  if (!context) return;
  const { tool } = entry;
  entry.remove = registerWithModelContext(context, {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
    execute: (input, options) => runTool(tool, input, options?.signal),
  });
}

/**
 * Declare a tool. The returned function removes it.
 *
 * A second tool with the same name replaces the first, as a remounting screen
 * replaces its own commands.
 */
export function registerPageTool(tool: PageTool): () => void {
  if (!NAME_PATTERN.test(tool.name)) throw new Error(`[webmcp] '${tool.name}' is not a valid tool name`);
  const previous = entries.value.get(tool.name);
  previous?.remove?.();
  const entry: Entry = { tool: tool as PageTool, remove: null };
  entries.value.set(tool.name, entry);
  publish(entry);
  touch();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (entries.value.get(tool.name) !== entry) return;
    entry.remove?.();
    entries.value.delete(tool.name);
    touch();
  };
}

/** Hand every declared tool, and every later one, to `modelContext`. */
export function connectPageTools(modelContext: ModelContextLike): void {
  if (context === modelContext) return;
  disconnectPageTools();
  context = modelContext;
  for (const entry of entries.value.values()) publish(entry);
}

/** Take every tool back from the browser. The declarations stay. */
export function disconnectPageTools(): void {
  for (const entry of entries.value.values()) {
    entry.remove?.();
    entry.remove = null;
  }
  context = null;
}

export function isConnected(): boolean {
  return context !== null;
}

/** The declared tools, by name. Reactive. */
export function pageTools(): PageTool[] {
  return [...entries.value.values()].map((entry) => entry.tool);
}

export function findPageTool(name: string): PageTool | null {
  return entries.value.get(name)?.tool ?? null;
}

/** Test seam: module state has to be clearable between specs. */
export function resetPageToolsForTest(): void {
  disconnectPageTools();
  entries.value = new Map();
}
