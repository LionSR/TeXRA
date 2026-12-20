/**
 * The one rule for which actions a run's state licenses (`RunView.actions`),
 * and the rejection every handler words when a run no longer takes one.
 */
import {
  isLoopDriven,
  isPlainAgentIdentity,
  type RunAction,
} from '@shared/schemas';

import { hasSavedSteps, isInterrupted, type RunView } from './sessionView';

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
 * a program) its compaction, unless it is still starting (no loop step and no
 * finished point yet). Nothing that rewrites or removes a run's files or
 * history is offered while it is live. Any run this process can act on can be
 * renamed, and a conversation whose first turn has ended forked (at its latest
 * finished point, before any turn it is in now). After, a run can be deleted; a
 * plain agent's conversation run again from the launch form. Resume is offered
 * where it is the way to continue: on any loop-driven run that was
 * interrupted. A finished conversation continues through its composer.
 * Whether a resume can proceed is `continuationOf`'s.
 */
export function runActions(
  run: Pick<
    RunView,
    | 'controlledElsewhere'
    | 'holder'
    | 'outcome'
    | 'position'
    | 'turn'
    | 'identity'
    | 'program'
    | 'forkPoint'
    | 'takesFollowUps'
  >,
): RunAction[] {
  if (run.controlledElsewhere) return inspectActions();
  if (run.holder === 'here') {
    const agent = run.identity.kind === 'agent';
    // Nothing to compact while its first activation has taken no loop step.
    const compact = agent && !run.program && hasSavedSteps(run);
    return [
      'stop',
      ...(agent ? (['grant'] as const) : []),
      ...(compact ? (['compact'] as const) : []),
      'rename',
      ...(forkable(run) ? (['fork'] as const) : []),
      ...inspectActions(),
    ];
  }
  const actions: RunAction[] = ['delete', 'rename'];
  const ended = run.outcome !== null;
  // An external agent's conversation continues by a message, not a resume.
  if (
    isLoopDriven(run.identity) &&
    continuesFromRows({ ...run, ended }) &&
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
 * Whether a run continues from its own rows: a loop-driven run (born with
 * its opening) does, whatever its outcome, unless a background script
 * or program has ended (its result is final); any other run does
 * when it takes messages (an external agent's conversation, which its next
 * message resumes), and a process child, which takes none, does not. The
 * one standing
 * `continuationOf` reads from a run's records and `runActions` from its
 * view, so the two never decide apart.
 */
export const continuesFromRows = (
  run: Pick<RunView, 'identity' | 'program' | 'takesFollowUps'> & {
    readonly ended: boolean;
  },
): boolean =>
  isLoopDriven(run.identity)
    ? !(run.ended && (run.identity.kind === 'script' || run.program))
    : run.takesFollowUps;

/** A conversation with a finished point to cut at: a plain agent's run, not
 *  a program, whose first turn has ended. */
const forkable = (
  run: Pick<RunView, 'identity' | 'program' | 'forkPoint'>,
): boolean =>
  isPlainAgentIdentity(run.identity) && !run.program && run.forkPoint !== null;

/** Why a run no longer takes `action`: the rejection every handler words. */
export function runActionRejection(
  run: Pick<RunView, 'holder' | 'label'>,
  action: RunAction,
): string {
  const what = ACTION_LABEL[action];
  if (run.holder === 'here')
    return `${what} is not available while “${run.label}” is running; stop it first.`;
  return `${what} is not available for “${run.label}” in its current state.`;
}

const ACTION_LABEL: Record<RunAction, string> = {
  stop: 'Stop',
  grant: 'An approval grant',
  compact: 'Compaction',
  resume: 'Resume',
  runAgain: 'Run again',
  fork: 'Forking',
  delete: 'Deleting',
  rename: 'Renaming',
  openRunStorage: 'Opening the run folder',
  export: 'Export',
  copy: 'Copy',
};
