/**
 * The /executions listing: every run in the session, most recent first,
 * each marked with where it stands relative to the caller, how much
 * input it has not read yet and when it continues by itself. Any listed tool-use run can be messaged
 * (tmux's `list-sessions`).
 *
 * Not `listRuns` in `@agent/storage/runListing`: that is the history list, the
 * runs a user started themselves, with their records. This one is the live
 * session's view of every run, for an agent to address.
 */

// Third-party imports
import { HashMap, Effect, Predicate } from 'effect';

// Local imports
import { openProject, openProjects } from '@agent/runtime/peerSessions';
import { projectName, SessionRoots } from '@platform/workspaceRoots';
import type { RunId } from '@shared/schemas';
import {
  continuesAt,
  inRunTree,
  runViewOf,
  type RunView,
} from '@shared/session/sessionView';
import { SessionViewAccess } from '@shared/session/runHistory';
import { executed } from '@tools/core/result';
import { formatLocalTime } from '@utils/text/stringUtils';

// Local file imports
import { formatListingLine } from '@builtins/executionFormatters';

/** The runs of the caller's project, as the run asking (`caller`) relates
 *  to each, or those of another open `project`. */
export const listExecutions = Effect.fn('listExecutions')(function* (
  caller: RunId,
  offset: number,
  limit: number,
  project?: string | null,
) {
  if (project != null && project !== projectName(yield* SessionRoots))
    return yield* listRuns(caller, offset, limit).pipe(
      Effect.provide(yield* openProject(project)),
    );
  const listed = yield* listRuns(caller, offset, limit);
  const others = [...(yield* openProjects).keys()];
  return others.length === 0
    ? listed
    : executed(
        `${listed.output}\n\nOther open projects (pass project to list one):\n${others.join('\n')}`,
      );
});

/** One page of the runs of the session it is provided. */
const listRuns = Effect.fn('listRuns')(function* (
  caller: RunId,
  offset: number,
  limit: number,
) {
  const { view, page } = yield* (yield* SessionViewAccess).runPage(
    offset,
    limit,
  );
  const total = HashMap.size(view.runs);
  if (total === 0) return executed('No run history found.');
  if (page.length === 0) {
    return executed(
      `Executions (${total} in all): none at offset ${offset}. The last is at offset ${total - 1}.`,
    );
  }

  const asking = runViewOf(view, caller);
  const relationTo = (run: RunView): string | undefined => {
    if (run.id === caller) return '(you)';
    if (!asking || run.rootId !== asking.rootId) return undefined;
    if (asking.parentId === run.id) return '(your orchestrator)';
    if (run.parentId === caller) return '(your subagent)';
    if (run.parentId !== null && run.parentId === asking.parentId)
      return '(your sibling)';
    if (inRunTree(view, asking, run.id)) return '(your upstream orchestrator)';
    if (inRunTree(view, run, caller)) return '(your downstream subagent)';
    return undefined;
  };
  // A note a run wrote itself for a later time is not unread input: the
  // run continues by itself at that time, which a caller about to message
  // or wait for it needs to know.
  const marks = (run: RunView): string => {
    const due = continuesAt(run);
    const unread = run.queuedFollowUps.filter(
      (queued) => queued.due === undefined,
    ).length;
    return [
      relationTo(run),
      unread > 0 ? `unread=${unread}` : undefined,
      due === undefined ? undefined : `wakes=${formatLocalTime(due)}`,
    ]
      .filter(Predicate.isNotUndefined)
      .join('  ');
  };

  const end = offset + page.length;
  const more =
    end < total
      ? `\n(${total - end} more; use offset: ${end} to see next page)`
      : '';

  return executed(
    `Executions (showing ${offset + 1}–${end} of ${total}, most recent first):\n\n${page.map((run) => formatListingLine(view, run, marks(run))).join('\n')}${more}`,
  );
});
