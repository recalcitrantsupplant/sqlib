/**
 * The page tools of a work area with one text editor: queries, rule sets, data
 * graphs.
 *
 * Each area supplies its own state and actions; this file builds the same set
 * of tools over them, named `<area>.<verb>`:
 *
 * | Tool | Does |
 * | --- | --- |
 * | `setText` | Replace the editor text |
 * | `editText` | Replace one exact string in the editor text |
 * | `setDetails` | Set the name and description |
 * | `run` | Run what is on screen and return a capped result |
 * | `save` | Save a new version |
 * | `discard` | Throw the unsaved edits away |
 *
 * Every edit goes through the area's own setter, so it autosaves a draft the
 * way typing does, and the person sees it in the editor.
 */
import { PageToolError, type PageTool } from './pageTools';
import type { JsonSchema } from './schema';

export interface EditorToolTargets {
  editor?: string;
  run?: string;
  save?: string;
  name?: string;
  discard?: string;
}

export interface EditorToolsOptions {
  /** The tool name prefix: `query`, `ruleSet`, `dataGraph`. */
  area: string;
  /** The record in prose: `query`, `rule set`. */
  noun: string;
  /** The editor language in prose: `SPARQL`, `SRL`. */
  language: string;
  /** Absent for an area with no text editor, such as the group canvas. */
  getText?: () => string;
  setText?: (text: string) => void;
  details?: {
    getName: () => string;
    setName: (name: string) => void;
    getDescription: () => string;
    setDescription: (description: string) => void;
    /** Write the details through, where the area keeps them on the saved record. */
    commit?: () => Promise<unknown> | unknown;
  };
  run?: {
    start: () => Promise<unknown>;
    /** The last result, summarised (`results.ts`). */
    result: () => unknown;
    error?: () => string | null;
    disabledReason?: () => string | null;
  };
  save?: {
    start: () => Promise<unknown>;
    canSave: () => boolean;
    needsName?: () => boolean;
    /** Read after a save, for the agent: the new version, say. */
    report?: () => unknown;
  };
  discard?: {
    start: () => unknown;
    hasDraft: () => boolean;
  };
  targets?: EditorToolTargets;
}

const TEXT: JsonSchema = { type: 'string', description: 'The whole text.' };

export function editorTools(options: EditorToolsOptions): PageTool[] {
  const { area, noun, language, targets = {} } = options;
  const tools: PageTool[] = [];
  const at = (selector: string | undefined) => () => selector ?? null;

  const { getText, setText } = options;
  if (getText && setText) tools.push({
    name: `${area}.setText`,
    title: `Edit ${noun}`,
    description: `Replace the ${language} text of the open ${noun}. The edit becomes an unsaved draft, as typing does.`,
    inputSchema: { type: 'object', properties: { text: TEXT }, required: ['text'], additionalProperties: false },
    target: at(targets.editor),
    execute: (input) => {
      setText(String(input.text));
      return { ok: true, length: getText().length };
    },
  } satisfies PageTool);

  if (getText && setText) tools.push({
    name: `${area}.editText`,
    title: `Edit ${noun}`,
    description: `Replace one exact string in the ${language} text of the open ${noun}. Fails when the string is absent or occurs more than once; add context to make it unique.`,
    inputSchema: {
      type: 'object',
      properties: {
        find: { type: 'string', minLength: 1, description: 'The exact text to replace.' },
        replace: { type: 'string', description: 'The text to put in its place.' },
      },
      required: ['find', 'replace'],
      additionalProperties: false,
    },
    target: at(targets.editor),
    execute: (input) => {
      const find = String(input.find);
      const text = getText();
      const first = text.indexOf(find);
      if (first === -1) throw new PageToolError('The text to find is not in the editor');
      if (text.indexOf(find, first + 1) !== -1) {
        throw new PageToolError('The text to find occurs more than once; include more of the text around it');
      }
      setText(text.slice(0, first) + String(input.replace) + text.slice(first + find.length));
      return { ok: true, length: getText().length };
    },
  } satisfies PageTool);

  const details = options.details;
  if (details) {
    tools.push({
      name: `${area}.setDetails`,
      title: `Rename ${noun}`,
      description: `Set the name, the description, or both, of the open ${noun}.`,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1 },
          description: { type: 'string' },
        },
        additionalProperties: false,
      },
      target: at(targets.name),
      execute: async (input) => {
        if (input.name === undefined && input.description === undefined) {
          throw new PageToolError('Give a name, a description, or both');
        }
        if (typeof input.name === 'string') details.setName(input.name.trim());
        if (typeof input.description === 'string') details.setDescription(input.description);
        await details.commit?.();
        return { ok: true, name: details.getName(), description: details.getDescription() };
      },
    } satisfies PageTool);
  }

  const run = options.run;
  if (run) {
    tools.push({
      name: `${area}.run`,
      title: `Run ${noun}`,
      description: `Run the open ${noun} as it is on screen, with the backend and arguments shown. Returns at most 50 rows and the total; the person sees the full result.`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { untrustedContentHint: true },
      target: at(targets.run),
      execute: async () => {
        const blocked = run.disabledReason?.();
        if (blocked) throw new PageToolError(blocked);
        await run.start();
        const error = run.error?.() ?? null;
        if (error) return { error };
        return { result: run.result() };
      },
    } satisfies PageTool);
  }

  const save = options.save;
  if (save) {
    tools.push({
      name: `${area}.save`,
      title: `Save ${noun}`,
      description: `Save the open ${noun} as a new version. A new ${noun} needs a name: pass it here or set it first with ${area}.setDetails.`,
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', minLength: 1, description: `A name for a new ${noun}.` } },
        additionalProperties: false,
      },
      annotations: { consequentialHint: true },
      target: at(targets.save),
      execute: async (input) => {
        if (typeof input.name === 'string' && details) details.setName(input.name.trim());
        if (save.needsName?.()) throw new PageToolError(`Name the ${noun} before saving: pass name`);
        if (!save.canSave()) throw new PageToolError(`There is nothing to save: the ${noun} has no unsaved change`);
        await save.start();
        return { ok: true, ...(save.report ? { saved: save.report() } : {}) };
      },
    } satisfies PageTool);
  }

  const discard = options.discard;
  if (discard) {
    tools.push({
      name: `${area}.discard`,
      title: `Discard ${noun} edits`,
      description: `Throw away the unsaved edits of the open ${noun} and show its saved version again.`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { consequentialHint: true },
      target: at(targets.discard),
      execute: async () => {
        if (!discard.hasDraft()) throw new PageToolError(`The ${noun} has no unsaved edits`);
        await discard.start();
        return { ok: true };
      },
    } satisfies PageTool);
  }

  return tools;
}
