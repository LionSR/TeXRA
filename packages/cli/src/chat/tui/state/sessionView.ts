/**
 * Ink components read the run listing or the transcript they display
 * from the same session snapshot.
 *
 * Bound once per chat session by `runChat` from the runtime session's
 * `view`; a component rendered before that is a programming error, not a
 * case to paper over with an empty view.
 */
import { computed, signal, type Signal } from '@lit-labs/signals';
import { Cause, type Fiber, Stream } from 'effect';
import { useMemo } from 'react';
import { readIntoSignal } from '@texra/shared/signals';
import {
  isChildRun,
  runViewOf,
  type RunId,
  type RunView,
  type SessionView,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
import type { Session } from '@texra-ai/worldline';
import type { ProcessRuntime } from '@texra-ai/worldline/host';
import { useSignal } from './useSignal';

/** A transcript row as the TUI reads it off the session view. */
export type TranscriptRow = TranscriptView['rows'][number];
/** A tool call's row. */
export type ToolRow = Extract<TranscriptRow, { kind: 'tool' }>;

/** The bound bridge, itself a signal so a computed over the view (the
 *  approval Surface's foreground) re-tracks when a chat session rebinds. */
const bound = signal<
  | {
      readonly view$: Signal.State<SessionView>;
      readonly reader: Fiber.Fiber<void>;
    }
  | undefined
>(undefined);

/**
 * Bridge a session's view level into the TUI's signal; returns the unbind.
 * The terminal reads the view through its exit drain, so the reader lives
 * on the process runtime until the chat explicitly unbinds it.
 *
 * A session's `view.changes` is the level stream that fails when the session view
 * dies, so a TUI never freezes on a dead session view with nothing to say.
 * `onFailure` is that word, as the one error the cause squashes to, so the
 * entry that binds needs no Effect vocabulary.
 */
export function bindSessionView(
  runtime: ProcessRuntime,
  view: Pick<Session['view'], 'current' | 'changes'>,
  options: { readonly onFailure?: (error: unknown) => void } = {},
): () => void {
  bound.get()?.reader.interruptUnsafe();
  const changes = view.changes.pipe(
    Stream.catchCause((cause) => {
      if (!Cause.hasInterruptsOnly(cause)) {
        options.onFailure?.(Cause.squash(cause));
      }
      return Stream.empty;
    }),
  );
  const view$ = signal(view.current());
  const reader = runtime.runFork(readIntoSignal(view$, changes));
  bound.set({ view$, reader });
  return () => {
    if (bound.get()?.reader !== reader) return;
    reader.interruptUnsafe();
    bound.set(undefined);
  };
}

/** The bound view signal. */
export function sessionView(): Signal.State<SessionView> {
  const current = bound.get();
  if (!current) {
    throw new Error(
      'The session view is not bound: call bindSessionView(runtime, session.view) before rendering the TUI.',
    );
  }
  return current.view$;
}

/** The run list, requests and controls stay put while text streams.
 * Read the transcript itself from `sessionView()`. */
export const listing = computed(() => sessionView().get().listing);

/** An unrelated listing change leaves this pane's run unchanged. */
export function useRun(id: RunId | undefined) {
  return useSignal(
    useMemo(
      () =>
        computed(() =>
          id === undefined ? undefined : runViewOf(listing.get(), id),
        ),
      [id],
    ),
  );
}

/** The child run a kill targets, while its `actions` offers a stop. */
export function killableRunId(run: RunView | undefined): RunId | undefined {
  return isChildRun(run) && run.actions.includes('stop') ? run.id : undefined;
}

/** The run a resume picks up, while its `actions` offers one. */
export function resumableRunId(run: RunView | undefined): RunId | undefined {
  return run?.actions.includes('resume') === true ? run.id : undefined;
}

/** The name a run goes by on this surface: `main` for a root, the
 *  session view's label below it. */
export function runLabelOf(run: RunView): string {
  return isChildRun(run) ? run.label : 'main';
}
