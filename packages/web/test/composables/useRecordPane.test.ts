/**
 * How a work area tells the workspace that its record has loaded: only the
 * latest load of the latest work area counts.
 */
import { describe, it, expect } from 'vitest';
import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import { provideRecordPane, useRecordPane, type RecordPaneReporter } from '@/composables/useRecordPane';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup(children: number) {
  const settled: Array<[string, number]> = [];
  const cleared: number[] = [];
  let token = 0;
  const reporters: RecordPaneReporter[] = [];
  const Child = defineComponent({
    setup() {
      reporters.push(useRecordPane());
      return () => h('div');
    },
  });
  const Parent = defineComponent({
    setup() {
      provideRecordPane({
        started: () => ++token,
        settled: (id, t) => settled.push([id, t]),
        cleared: (t) => cleared.push(t),
      });
      return () => h('div', Array.from({ length: children }, () => h(Child)));
    },
  });
  mount(Parent);
  return { settled, cleared, reporters };
}

describe('useRecordPane', () => {
  it('settles a record when its load ends, failed or not', async () => {
    const { settled, reporters } = setup(1);
    await reporters[0]!.track('urn:a', Promise.resolve());
    await reporters[0]!.track('urn:b', Promise.reject(new Error('gone'))).catch(() => {});
    expect(settled).toEqual([['urn:a', 1], ['urn:b', 1]]);
  });

  it('drops a load that a later one replaced', async () => {
    const { settled, reporters } = setup(1);
    const first = deferred();
    const second = deferred();
    const a = reporters[0]!.track('urn:x', first.promise);
    const b = reporters[0]!.track('urn:x', second.promise);
    first.resolve();
    await a;
    expect(settled).toEqual([]);
    second.resolve();
    await b;
    expect(settled).toEqual([['urn:x', 1]]);
  });

  it('drops a load in flight when the work area drops its record', async () => {
    const { settled, cleared, reporters } = setup(1);
    const load = deferred();
    const tracked = reporters[0]!.track('urn:x', load.promise);
    reporters[0]!.cancel();
    load.resolve();
    await tracked;
    expect(settled).toEqual([]);
    expect(cleared).toEqual([1]);
  });

  it('gives each work area its own token', async () => {
    const { settled, reporters } = setup(2);
    await reporters[0]!.track('urn:old', Promise.resolve());
    await reporters[1]!.track('urn:new', Promise.resolve());
    expect(settled).toEqual([['urn:old', 1], ['urn:new', 2]]);
  });

  it('does nothing outside a workspace', async () => {
    const Lone = defineComponent({
      setup() {
        const pane = useRecordPane();
        void pane.track('urn:x', Promise.resolve());
        pane.cancel();
        return () => h('div');
      },
    });
    expect(() => mount(Lone)).not.toThrow();
  });
});
