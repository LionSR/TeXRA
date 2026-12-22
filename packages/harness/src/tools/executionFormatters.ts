/**
 * The display model the /executions listing, its summary and a process's
 * output share: a run's category, its listing line and what may be said
 * about its status.
 *
 * Every fact comes off the session view's `RunView`. The view already decides
 * what a run is, what it is called, what may be said about its status and who
 * its parent is, so nothing here reads a
 * durable row or re-derives liveness from a missing in-process handle.
 */

import {
  modelFailureMessage,
  type RunId,
  type RunIdentity,
} from '@shared/schemas';
import {
  isInterrupted,
  outcomeOf,
  runViewOf,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';
import { formatUtcSecond } from '@utils/text/stringUtils';

/**
 * The display category of a run: an agent run is a conversation (`agent`)
 * or a task (`task`, a run opened on a plugin's program); every other run
 * shows what it IS (`process` / `script`).
 */
export type RunDisplayCategory = 'task' | RunIdentity['kind'];

/** Every display category, for a path every run serves. */
export const ALL_KINDS: readonly RunDisplayCategory[] = Object.freeze([
  'agent',
  'task',
  'process',
  'script',
]);

export function runDisplayCategory(run: RunView): RunDisplayCategory {
  return run.identity.kind === 'agent' && run.program
    ? 'task'
    : run.identity.kind;
}

/**
 * What may be said about a run's status, in the session view's own words: how
 * it ended or the kind of its standing, plus the clause naming the fact that forbids a terminal
 * reading — interrupted (nobody owns it and nothing recorded how it ended),
 * held by another process, or unreadable. "No handle in this process" is never
 * on its own a reason to call a run finished, and the session view is what
 * knows the difference.
 */
export function formatRunStatus(run: RunView): string {
  const word = outcomeOf(run) ?? run.standing.kind;
  const notice = describeRunNotice(run);
  return notice === null ? word : `${word}: ${notice}`;
}

/** The session view's notice on `run` (`RunView.statusNotice`) as the
 *  model reads it; null when there is none. Hosts word it through the app's copy. */
export function describeRunNotice(run: RunView): string | null {
  if (isInterrupted(run))
    return run.actions.includes('resume')
      ? 'the process running it stopped before it finished; resume it to continue'
      : 'the process running it stopped before it finished, so its outcome is unknown';
  const { standing } = run;
  if (standing.kind === 'waiting' && standing.failed !== undefined)
    return `its last turn failed: ${modelFailureMessage(standing.failed.failure)}`;
  return run.statusNotice;
}

/** Another run as a line about this one names it: its id, which addresses
 *  it, then its name. */
export function namedRun(view: SessionListing, id: RunId): string {
  const name = runViewOf(view, id)?.label;
  return name === undefined ? id : `${id} (${name})`;
}

/** One /executions line. `marks` is what the line says about the run
 *  relative to the caller: its relation and unread input. */
export function formatListingLine(
  view: SessionListing,
  run: RunView,
  marks: string,
): string {
  const ts = formatUtcSecond(run.launchedAt);
  const modelTag = run.modelLabel === null ? '' : `  ${run.model}`;
  const parentSuffix =
    run.parentId === null ? '' : `  parent=${namedRun(view, run.parentId)}`;
  const service = run.messageSource ? `  via ${run.messageSource.service}` : '';
  const markSuffix = marks ? `  ${marks}` : '';
  const descSuffix = run.description ? `: ${run.description}` : '';
  return `${run.id}  ${ts}  ${run.label}  ${runDisplayCategory(run)}${modelTag}  [${formatRunStatus(run)}]${parentSuffix}${service}${markSuffix}${descSuffix}`;
}
