/**
 * The one rule for which actions a run's state licenses (`RunView.actions`),
 * and the rejection every handler words when a run no longer takes one.
 */
import {
  isLoopDriven,
  isPlainAgentIdentity,
  type RunAction,
} from '@shared/schemas';

import {
  failedTurnOf,
  hasSavedSteps,
  isHeld,
  isInterrupted,
  type RunView,
} from './sessionView';

/** Opening the run's folder, exporting its conversation, copying its
 *  diagnostics: what any run offers, a fresh list per run so no two views
 *  share one array. */
const inspectActions = (): RunAction[] => ['openRunStorage', 'export', 'copy'];

/**
 * The one rule for which actions a run's state licenses, applied by the session
 * view into `RunView.actions`. A run this process
 * holds (working, waiting, or spawned and not started yet) can be stopped, an
 * idle one too (stopping is how a person ends a conversation that waits for its
 * next message); an agent's run takes approval grants, and a conversation (not
 * a program) its compaction and the rewrite of a draft over it, unless it is still starting (no loop step and no
 * finished point yet). Nothing that rewrites or removes a run's files or
 * history is offered while it is live. Any run this process can act on can be
 * renamed, and a conversation whose first turn has ended forked (at its latest
 * finished point, before any turn it is in now). After, a run can be deleted; a
 * plain agent's conversation run again from the launch form. Resume is offered
 * where it is the way to continue: on an interrupted conversation. A
 * finished one continues through its composer, and one waiting after a
 * failed turn can also send that turn again (`retry`), held here or not.
 * Whether a resume can proceed is `continuationOf`'s.
 */
export function runActions(
  run: Pick<
    RunView,
    | 'controlledElsewhere'
    | 'standing'
    | 'turn'
    | 'identity'
    | 'program'
    | 'finishedTurn'
    | 'takesFollowUps'
  >,
): RunAction[] {
  if (run.controlledElsewhere) return inspectActions();
  if (isHeld(run)) {
    const agent = run.identity.kind === 'agent';
    // No conversation yet while its first activation has taken no loop step.
    const conversation = agent && !run.program && hasSavedSteps(run);
    return [
      'stop',
      ...(canRetry(run) ? (['retry'] as const) : []),
      ...(agent ? (['grant'] as const) : []),
      ...(conversation ? (['compact', 'rewriteDraft'] as const) : []),
      'rename',
      ...(forkable(run) ? (['fork'] as const) : []),
      ...inspectActions(),
    ];
  }
  const actions: RunAction[] = ['delete', 'rename'];
  if (canRetry(run)) actions.push('retry');
  // An external agent's conversation continues by a message, not a resume.
  if (
    isLoopDriven(run.identity) &&
    continuesFromRows(run) &&
    isInterrupted(run)
  )
    actions.push('resume');
  if (isPlainAgentIdentity(run.identity)) {
    // A program is started by an agent or a command, not by the launch
    // form Run again opens.
    if (!run.program) actions.push('runAgain');
    if (forkable(run)) actions.push('fork');
  }
  return [...actions, ...inspectActions()];
}

/**
 * Whether a run continues from its own rows: a conversation does, whatever
 * its outcome. A background script or a program never does: the one call it
 * makes may have changed something, so it is not made again. Any other run
 * does when it takes messages (an external agent's conversation, which its
 * next message resumes), and a process child, which takes none, does not.
 * The one standing `continuationOf` reads from a run's records and
 * `runActions` from its view, so the two never decide apart.
 */
export const continuesFromRows = (
  run: Pick<RunView, 'identity' | 'program' | 'takesFollowUps'>,
): boolean =>
  isLoopDriven(run.identity)
    ? run.identity.kind !== 'script' && !run.program
    : run.takesFollowUps;

/** Whether a run launched to run once has ended: a person can read or fork
 *  it, not continue it. A report its children queue still resumes it
 *  (`continuationOf`). */
export const isEndedOneShot = (
  run: Pick<RunView, 'standing' | 'takesFollowUps'>,
): boolean => run.standing.kind === 'ended' && !run.takesFollowUps;

/** A conversation whose last turn ended on a failed model call, which can
 *  be sent again: by its loop here, or after a resume. */
const canRetry = (
  run: Pick<RunView, 'standing' | 'identity' | 'program' | 'takesFollowUps'>,
): boolean => failedTurnOf(run) !== undefined && continuesFromRows(run);

/** A conversation with a finished point to cut at: a plain agent's run, not
 *  a program, whose first turn has ended. */
const forkable = (
  run: Pick<RunView, 'identity' | 'program' | 'finishedTurn'>,
): boolean =>
  isPlainAgentIdentity(run.identity) &&
  !run.program &&
  run.finishedTurn !== null;

/** Why a run no longer takes `action`: the rejection every handler words. */
export function runActionRejection(
  run: Pick<RunView, 'standing' | 'label'>,
  action: RunAction,
): string {
  const what = ACTION_LABEL[action];
  if (isHeld(run))
    return `${what} is not available while “${run.label}” is running; stop it first.`;
  return `${what} is not available for “${run.label}” in its current state.`;
}

const ACTION_LABEL: Record<RunAction, string> = {
  stop: 'Stop',
  grant: 'An approval grant',
  compact: 'Compaction',
  rewriteDraft: 'Polishing a draft over the conversation',
  resume: 'Resume',
  retry: 'Trying again',
  runAgain: 'Run again',
  fork: 'Forking',
  delete: 'Deleting',
  rename: 'Renaming',
  openRunStorage: 'Opening the run folder',
  export: 'Export',
  copy: 'Copy',
};
