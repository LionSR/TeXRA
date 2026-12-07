/**
 * Subagent progress update types.
 *
 * These are pure data types with no implementation dependencies,
 * shared by the agent runtime and the tools to communicate subagent
 * progress.
 */

/** Periodic overview of tool-use subagent activity. */
interface OverviewProgressUpdate {
  readonly kind: 'overview';
  readonly toolCallCount: number;
  readonly filesChanged: number;
}

/** A tool-use subagent proposed a plan with this objective. */
interface PlanProgressUpdate {
  readonly kind: 'plan';
  readonly objective: string;
}

/** Subagent has finished initialization and is about to call the model. */
interface StartedProgressUpdate {
  readonly kind: 'started';
}

export type SubagentProgressUpdate =
  | PlanProgressUpdate
  | OverviewProgressUpdate
  | StartedProgressUpdate;

/** Fires on meaningful subagent progress: plan changes, tool-call milestones
 *  and the model's first call. */
export type SubagentProgressNotify = (update: SubagentProgressUpdate) => void;
