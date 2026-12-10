import { test, expect, type Page, type Route } from './fixtures/test';
import { mockSidebarCollections } from './fixtures/collections';
import { API_HOST, listRoute } from './api-origin';
import { scratchUrl } from './navigate';

/**
 * The WebMCP page tools, through a fake `document.modelContext`.
 *
 * The fake keeps each registered tool and drops it when its signal aborts, as
 * the draft of 24 November 2026 says. A spec calls a tool the way the browser
 * would, through the `execute` the page registered. Design:
 * `docs/design/webmcp.md`.
 */

const LIBRARY = {
  id: 'urn:sqlib:library:test-1',
  name: 'Test Library',
  description: null,
  defaultBackend: null,
  dateCreated: '2024-01-01T00:00:00Z',
  dateModified: '2024-01-01T00:00:00Z',
};

declare global {
  interface Window {
    __webmcp?: {
      names: () => string[];
      call: (name: string, input: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

function installFakeModelContext() {
  type Tool = { name: string; execute: (input: Record<string, unknown>) => Promise<unknown> };
  const tools = new Map<string, Tool>();
  const context = {
    registerTool(tool: Tool, options?: { signal?: AbortSignal }) {
      tools.set(tool.name, tool);
      options?.signal?.addEventListener('abort', () => {
        if (tools.get(tool.name) === tool) tools.delete(tool.name);
      });
    },
  };
  Object.defineProperty(document, 'modelContext', { value: context, configurable: true });
  window.__webmcp = {
    names: () => [...tools.keys()].sort(),
    call: (name, input) => {
      const tool = tools.get(name);
      if (!tool) return Promise.reject(new Error(`${name} is not registered`));
      return tool.execute(input);
    },
  };
}

const toolNames = (page: Page) => page.evaluate(() => window.__webmcp?.names() ?? []);
const callTool = (page: Page, name: string, input: Record<string, unknown> = {}) =>
  page.evaluate(([tool, args]) => window.__webmcp!.call(tool, args), [name, input] as const);

async function openApp(page: Page, flagOn: boolean) {
  await mockSidebarCollections(page);
  await page.addInitScript(() => {
    window.localStorage.setItem('sparql-query-lib-scratch-migrated', '2026-08-06T00:00:00Z');
  });
  await page.addInitScript(installFakeModelContext);
  if (flagOn) {
    await page.route('**/config.json', async (route: Route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ featureFlags: { webmcp: true } }) });
    });
  }
  await page.route(`**//${API_HOST}/libraries`, async (route: Route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([LIBRARY]) });
  });
  await page.route(listRoute('/queries'), async (route: Route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.goto('/?section=queries', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="entity-list-sidebar"]');
}

test.describe('WebMCP page tools', () => {
  test('registers no tool while the flag is off', async ({ page }) => {
    await openApp(page, false);
    // Past the last connection retry.
    await page.waitForTimeout(4500);
    expect(await toolNames(page)).toEqual([]);
  });

  test.describe('with the flag on', () => {
    test.beforeEach(async ({ page }) => {
      await openApp(page, true);
      await expect.poll(() => toolNames(page)).toContain('screen.get');
    });

    test('offers the global tools on every screen', async ({ page }) => {
      const names = await toolNames(page);
      for (const name of ['screen.open', 'library.list', 'library.search', 'records.get', 'records.new', 'backends.list']) {
        expect(names).toContain(name);
      }
      expect(names).not.toContain('query.setText');
      const screen = await callTool(page, 'screen.get') as { library: { id: string } | null };
      expect(screen.library?.id).toBe(LIBRARY.id);
    });

    test('opens a new query, edits it on screen and rings the editor', async ({ page }) => {
      const opened = await callTool(page, 'records.new', { kind: 'query', name: 'Stations' }) as { open: { kind: string } | null };
      await expect(page).toHaveURL(scratchUrl('queries'));
      expect(opened.open?.kind).toBe('query');
      await expect.poll(() => toolNames(page)).toContain('query.setText');

      const pending = callTool(page, 'query.setText', { text: 'SELECT ?s WHERE { ?s ?p ?o }' });
      await expect(page.locator('[data-testid="agent-activity"]')).toContainText('Edit query');
      await expect(page.locator('[data-testid="agent-highlight"]')).toBeVisible();
      expect(await pending).toMatchObject({ ok: true });
      await expect(page.locator('.cm-content')).toContainText('SELECT ?s WHERE');

      expect(await callTool(page, 'query.editText', { find: '?x', replace: '?y' }))
        .toEqual({ error: 'The text to find is not in the editor' });
      expect(await callTool(page, 'query.setText', {})).toEqual({ error: 'text is required' });

      const screen = await callTool(page, 'screen.get') as { open: { kind: string; text: string } };
      expect(screen.open.kind).toBe('query');
      expect(screen.open.text).toContain('SELECT ?s WHERE');
    });

    test('drops the query tools when the query screen closes', async ({ page }) => {
      await callTool(page, 'records.new', { kind: 'query' });
      await expect.poll(() => toolNames(page)).toContain('query.setText');
      await callTool(page, 'screen.open', { section: 'rules' });
      await expect.poll(() => toolNames(page)).not.toContain('query.setText');
    });

    test('runs without a ring when the highlight is off', async ({ page }) => {
      await page.evaluate(() => window.localStorage.setItem('sqlib.agentHighlight', 'off'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect.poll(() => toolNames(page)).toContain('records.new');
      await callTool(page, 'records.new', { kind: 'query' });
      await expect.poll(() => toolNames(page)).toContain('query.setText');
      expect(await callTool(page, 'query.setText', { text: 'ASK {}' })).toMatchObject({ ok: true });
      await expect(page.locator('[data-testid="agent-highlight"]')).toHaveCount(0);
    });
  });
});
