import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectPageTools,
  disconnectPageTools,
  findPageTool,
  isConnected,
  PageToolError,
  pageTools,
  registerPageTool,
  resetPageToolsForTest,
  runTool,
  type PageTool,
} from '../../../src/lib/webmcp/pageTools';
import type { ModelContextTool } from '../../../src/lib/webmcp/modelContext';
import { resetAgentHighlightForTest, useAgentHighlight } from '../../../src/composables/useAgentHighlight';

function fakeContext() {
  const registered = new Map<string, ModelContextTool>();
  return {
    registered,
    registerTool(tool: ModelContextTool, options?: { signal?: AbortSignal }) {
      registered.set(tool.name, tool);
      options?.signal?.addEventListener('abort', () => registered.delete(tool.name));
    },
  };
}

const echo: PageTool = {
  name: 'test.echo',
  title: 'Echo',
  description: 'Return the input.',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  execute: (input) => ({ said: input.text }),
};

beforeEach(() => {
  resetPageToolsForTest();
  resetAgentHighlightForTest();
});

afterEach(() => {
  resetPageToolsForTest();
});

describe('registerPageTool', () => {
  it('refuses a name WebMCP does not allow', () => {
    expect(() => registerPageTool({ ...echo, name: 'bad name' })).toThrow();
  });

  it('holds a tool until the returned function removes it', () => {
    const remove = registerPageTool(echo);
    expect(findPageTool('test.echo')).not.toBeNull();
    remove();
    expect(pageTools()).toHaveLength(0);
  });

  it('keeps the newer tool when an older registration is removed', () => {
    const removeOld = registerPageTool(echo);
    registerPageTool({ ...echo, title: 'Echo 2' });
    removeOld();
    expect(findPageTool('test.echo')?.title).toBe('Echo 2');
  });
});

describe('connectPageTools', () => {
  it('hands over earlier and later tools, and takes them back', () => {
    const context = fakeContext();
    registerPageTool(echo);
    connectPageTools(context);
    expect(isConnected()).toBe(true);
    expect([...context.registered.keys()]).toEqual(['test.echo']);
    const removeLater = registerPageTool({ ...echo, name: 'test.later' });
    expect(context.registered.has('test.later')).toBe(true);
    removeLater();
    expect(context.registered.has('test.later')).toBe(false);
    disconnectPageTools();
    expect(context.registered.size).toBe(0);
    expect(pageTools()).toHaveLength(1);
  });

  it('passes the title, schema and annotations to the browser', () => {
    const context = fakeContext();
    connectPageTools(context);
    registerPageTool({ ...echo, annotations: { readOnlyHint: true } });
    expect(context.registered.get('test.echo')).toMatchObject({
      title: 'Echo',
      inputSchema: echo.inputSchema,
      annotations: { readOnlyHint: true },
    });
  });

  it('runs a call from the browser through runTool', async () => {
    const context = fakeContext();
    connectPageTools(context);
    registerPageTool(echo);
    await expect(context.registered.get('test.echo')!.execute({ text: 'hi' })).resolves.toEqual({ said: 'hi' });
    await expect(context.registered.get('test.echo')!.execute({})).resolves.toEqual({ error: 'text is required' });
  });
});

describe('runTool', () => {
  it('returns ok for a tool that returns nothing', async () => {
    await expect(runTool({ ...echo, execute: () => undefined }, { text: 'a' })).resolves.toEqual({ ok: true });
  });

  it('returns the message of a PageToolError', async () => {
    const tool = { ...echo, execute: () => { throw new PageToolError('Name the query first'); } };
    await expect(runTool(tool, { text: 'a' })).resolves.toEqual({ error: 'Name the query first' });
  });

  it('logs an unexpected error and still returns it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tool = { ...echo, execute: () => { throw new Error('boom'); } };
    await expect(runTool(tool, { text: 'a' })).resolves.toEqual({ error: 'boom' });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('shows the activity pill while the tool runs', async () => {
    const { activity } = useAgentHighlight();
    let during: string | null = null;
    await runTool({ ...echo, execute: () => { during = activity.value; } }, { text: 'a' });
    expect(during).toBe('Echo');
    expect(activity.value).toBeNull();
  });

  it('runs at once when the highlight is off', async () => {
    const highlight = useAgentHighlight();
    highlight.setEnabled(false);
    const started = Date.now();
    await runTool({ ...echo, target: () => 'body' }, { text: 'a' });
    expect(Date.now() - started).toBeLessThan(200);
    expect(highlight.mark.value).toBeNull();
  });
});
