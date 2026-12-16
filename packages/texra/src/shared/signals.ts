/**
 * Signal helpers shared across the webview apps and the terminal client,
 * over @lit-labs/signals.
 */

import { Signal } from '@lit-labs/signals';
import { Effect, Stream } from 'effect';

/** Publish only the latest value in each batch. The caller that binds a
 * session to its UI owns the reader's lifetime. */
export function readIntoSignal<A>(
  state: Signal.State<A>,
  changes: Stream.Stream<A>,
): Effect.Effect<void> {
  return Stream.runForEachArray(changes, (arr) =>
    Effect.sync(() => {
      const last = arr.at(-1);
      if (last !== undefined) state.set(last);
    }),
  );
}

type WatchableSignal = Parameters<Signal.subtle.Watcher['watch']>[number];

/**
 * Subscribe to one or more signals outside their notification phase.
 *
 * Signal Watchers fire only once until re-armed, and their notification phase
 * forbids signal reads. Coalesce notifications into one microtask so callers
 * may safely read the current graph, then re-arm unless the subscription was
 * disposed while that microtask was pending.
 */
export function subscribeToSignalChanges(
  signals: readonly WatchableSignal[],
  notify: () => void,
): () => void {
  // A Watcher reports a dependency write even when a computed value
  // stayed put. Read the whole selection together after the write.
  const values = signals.map((signal) => signal.get());
  let disposed = false;
  const watcher = new Signal.subtle.Watcher(() => {
    queueMicrotask(() => {
      if (disposed) return;
      // Re-arm in `finally`: a Watcher fires once and stays dormant until
      // `watch()` runs again, so letting a throw from a pending getter or
      // `notify()` skip it silently kills this subscription for the rest of the
      // process. For a React subscriber that means a component frozen on stale
      // data with no error and no recovery.
      try {
        let changed = false;
        for (const [i, signal] of signals.entries()) {
          const value = signal.get();
          if (Object.is(value, values[i])) continue;
          values[i] = value;
          changed = true;
        }
        if (changed) notify();
      } finally {
        watcher.watch();
      }
    });
  });
  watcher.watch(...signals);
  return () => {
    disposed = true;
    watcher.unwatch(...signals);
  };
}
