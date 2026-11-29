/**
 * How a record's work area tells the workspace that the record has loaded.
 *
 * A work area mounts with its blank-draft defaults ("Untitled query",
 * "Nothing saved yet", "0 lines") and fills them when its request for the
 * record answers. Until then the workspace covers the pane with placeholder
 * rows (`LibraryWorkspace.vue`). Each work area passes its load for `id` to
 * `track`, which reports the record settled when the load has finished,
 * whether it read the record or failed.
 *
 * Outside the workspace (a test mount, a dialog) nothing listens, and the
 * call does nothing.
 */
import { inject, provide, type InjectionKey } from 'vue';

export interface RecordPane {
  /**
   * A work area was set up: a new mount, or a remount of the same kind.
   * Returns its token. Only the latest work area's `settled` counts, so one
   * that is unmounting cannot lift the cover over its replacement.
   */
  started: () => number;
  settled: (id: string, token: number) => void;
  /** The work area dropped its record and shows blank defaults again. */
  cleared: (token: number) => void;
}

const KEY: InjectionKey<RecordPane> = Symbol('record-pane');

export function provideRecordPane(pane: RecordPane): void {
  provide(KEY, pane);
}

export interface RecordPaneReporter {
  /**
   * Report `id` settled when `work` finishes, unless a later `track` started
   * first: a record opened, closed and opened again settles once, when the
   * last load ends. Returns `work`, so a caller can still await or catch it.
   */
  track: <T>(id: string, work: Promise<T>) => Promise<T>;
  /**
   * The work area dropped its record: no id, or the one asked for could not
   * be read. A load still in flight no longer settles, and the next record
   * this work area opens is covered until it loads.
   */
  cancel: () => void;
}

/** Call once, in a work area's setup. */
export function useRecordPane(): RecordPaneReporter {
  const pane = inject(KEY, { started: () => 0, settled: () => {}, cleared: () => {} });
  const token = pane.started();
  let generation = 0;
  return {
    track(id, work) {
      const mine = ++generation;
      return work.finally(() => {
        if (mine === generation) pane.settled(id, token);
      });
    },
    cancel() {
      generation += 1;
      pane.cleared(token);
    },
  };
}
