/** What the session can observe or control on a run's fiber. */
// Third-party imports
import type { Effect } from 'effect';

// Local imports
import type { RequestError } from '@shared/session/runtimeRequest';

/**
 * What a host can ask of a running tool-use loop: the members something
 * reads, and nothing else. The loop attaches them to its run while it can
 * act on them; a stop is the run fiber's interruption, not a control. A
 * switch, a `/compact` or a retry is held in the loop's memory until the
 * loop takes it, as Codex holds them: a process that exits first drops it. A
 * run that ends first commits the switch with its end.
 */
export interface RunControls {
  /** Switch to `model` at the next model call, or at once while the loop
   *  waits for input; the latest switch asked wins. */
  switchModel(model: string): Effect.Effect<void>;
  /** Compact the history at the next request; a loop waiting for input
   *  wakes for it. */
  readonly compact: Effect.Effect<void>;
  /** Send the failed turn again, now: a loop waiting after one goes on. */
  readonly retry: Effect.Effect<void>;
  /** Rewrite a message the person is writing, over the conversation. The
   *  loop goes on meanwhile, and nothing enters its history. */
  rewriteDraft(text: string): Effect.Effect<string, RequestError>;
}

/** A run held in this process, from registration through finalization. */
export interface LiveRun {
  /** Whether a stop has claimed this fiber, even if its children are still
   *  running. */
  readonly stopping: Effect.Effect<boolean>;
  /** Whether its opening succeeded, once it is over. A failed opening has no
   *  activation to join. */
  readonly opened: Effect.Effect<boolean>;
  /** Its running loop's controls, while one runs here. */
  readonly controls: Effect.Effect<RunControls | undefined>;
  /** Resolves once the fiber driving it here has exited, with the failure
   *  it exited on: none when it returned or a stop interrupted it. A run
   *  with no stored end failed for that reason (its end was not saved). */
  readonly drained: Effect.Effect<Error | undefined>;
}
