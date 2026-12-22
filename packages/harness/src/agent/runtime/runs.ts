/** What the session can observe or control on a run's fiber. */
// Third-party imports
import type { Effect } from 'effect';

// Local imports
import type { RouteUnavailable } from '@common/errors/agentErrors';

/**
 * What a host can ask of a running tool-use loop: the members something
 * reads, and nothing else. The loop attaches them to its run while it can
 * act on them; a stop is the run fiber's interruption, not a control. A
 * switch, a `/compact` or a retry is held in the loop's memory until the
 * loop takes it, as Codex holds them: a process that exits first drops it. A
 * run that ends first commits the switch with its end.
 */
export interface RunControls {
  modelSwitchDisabledReason(
    model: string,
  ): Effect.Effect<string | undefined, RouteUnavailable>;
  /** Switch to `model` at the next model call, or at once while the loop
   *  waits for input; the latest switch asked wins. */
  switchModel(model: string): void;
  /** Compact the history at the next request; a loop waiting for input
   *  wakes for it. */
  compact(): void;
  /** Send the failed turn again, now: a loop waiting after one goes on. */
  retry(): void;
}

/** A run held in this process, from registration through finalization. */
export interface LiveRun {
  /** A stop has claimed this fiber, even if its children are still running. */
  readonly stopping: boolean;
  /** The opening has answered. A failed opening has no activation to join. */
  readonly opened: Effect.Effect<boolean>;
  /** A running loop can read input. An opening may fail and a loop
   *  that has exited may still be closing its resources. */
  readonly phase: 'opening' | 'running' | 'ending';
  /** Its running loop's controls, while one runs here. */
  readonly controls: RunControls | undefined;
  /** Resolves once the fiber driving it here has exited, with the failure
   *  it exited on: none when it returned or a stop interrupted it. A run
   *  with no stored end failed for that reason (its end was not saved). */
  readonly drained: Effect.Effect<Error | undefined>;
}
