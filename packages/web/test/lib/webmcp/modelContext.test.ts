import { afterEach, describe, expect, it, vi } from 'vitest';
import { findModelContext, registerWithModelContext, type ModelContextTool } from '../../../src/lib/webmcp/modelContext';

const tool: ModelContextTool = { name: 'a.b', description: 'd', execute: async () => null };

afterEach(() => {
  delete (document as unknown as { modelContext?: unknown }).modelContext;
  delete (navigator as unknown as { modelContext?: unknown }).modelContext;
});

describe('findModelContext', () => {
  it('prefers document.modelContext, then navigator.modelContext', () => {
    expect(findModelContext()).toBeNull();
    const fromNavigator = { registerTool: vi.fn() };
    (navigator as unknown as { modelContext: unknown }).modelContext = fromNavigator;
    expect(findModelContext()).toBe(fromNavigator);
    const fromDocument = { registerTool: vi.fn() };
    (document as unknown as { modelContext: unknown }).modelContext = fromDocument;
    expect(findModelContext()).toBe(fromDocument);
  });

  it('ignores an object with no registerTool', () => {
    (document as unknown as { modelContext: unknown }).modelContext = {};
    expect(findModelContext()).toBeNull();
  });
});

describe('registerWithModelContext', () => {
  it('aborts the signal on removal', () => {
    let signal: AbortSignal | undefined;
    const remove = registerWithModelContext({ registerTool: (_t, options) => { signal = options?.signal; } }, tool);
    expect(signal?.aborted).toBe(false);
    remove();
    expect(signal?.aborted).toBe(true);
  });

  it('calls unregister on an older build', () => {
    const unregister = vi.fn();
    const remove = registerWithModelContext({ registerTool: () => ({ unregister }) }, tool);
    remove();
    remove();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('calls unregister from a promise that resolves after removal', async () => {
    const unregister = vi.fn();
    let resolve: (value: unknown) => void = () => {};
    const remove = registerWithModelContext({ registerTool: () => new Promise((r) => { resolve = r; }) }, tool);
    remove();
    resolve({ unregister });
    await Promise.resolve();
    await Promise.resolve();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('logs and carries on when the browser refuses the tool', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remove = registerWithModelContext({ registerTool: () => { throw new Error('duplicate'); } }, tool);
    expect(() => remove()).not.toThrow();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
