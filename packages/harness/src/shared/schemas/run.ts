import { Schema } from 'effect';

/**
 * Canonical terminal outcome of an agent run — the single fact "how did this
 * run end", decided exactly once at the run-lifecycle boundary. Current
 * production writers use these values for terminal run, stage-end, and run
 * state.
 *
 * A stop requested by a user gives `cancelled`, a distinct outcome.
 */
export const RUN_OUTCOME = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
} as const;

/** How a run ended: completed, cancelled or failed. */
export const RunOutcomeSchema = Schema.Enum(RUN_OUTCOME);
/** How a run ended ({@link RunOutcomeSchema}). */
export type RunOutcome = typeof RunOutcomeSchema.Type;

/**
 * Where a run's loop stands: `ready` takes an activation (none yet, or its
 * last one ended), `running` is inside a turn, `waiting` between turns. How
 * it ended is the separate `RunOutcome`.
 */
export const RunPositionSchema = Schema.Literals([
  'ready',
  'running',
  'waiting',
]);
/** Where a run stands while it lasts ({@link RunPositionSchema}). */
export type RunPosition = typeof RunPositionSchema.Type;

/**
 * The actions a host can offer on a run. The session view computes each run's
 * set from its state ({@link runActions}); every host renders from that set and
 * every handler refuses an action the set no longer holds.
 */
const RUN_ACTIONS = [
  /** Stop a live run. */
  'stop',
  /** Grant the run an approval bypass while it works (a live agent's run). */
  'grant',
  /** Compact a live conversation (not a program). */
  'compact',
  /** Rewrite a message the person is writing, over a live conversation
   *  (`run.rewriteDraft`). */
  'rewriteDraft',
  /** Continue the run where it stopped. */
  'resume',
  /** Send the turn a failed model call ended again (`run.retry`). */
  'retry',
  /** Open the launch form on the run's saved setup, to change and start. */
  'runAgain',
  /** A new task holding this conversation (`run.fork`). */
  'fork',
  /** Remove the run and its folder from history. */
  'delete',
  /** Give the run the user's own title. */
  'rename',
  /** Read-only: open its folder, export its conversation, copy its diagnostics. */
  'openRunStorage',
  'export',
  'copy',
] as const;
export const RunActionSchema = Schema.Literals(RUN_ACTIONS);
/** Something a person may do to a run, which its view lists. */
export type RunAction = typeof RunActionSchema.Type;
