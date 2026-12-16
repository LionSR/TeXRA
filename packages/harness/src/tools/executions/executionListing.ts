/**
 * The /executions listing: every run in the session, most recent first,
 * each marked with where it stands relative to the caller and how much
 * input it has not read yet. Any listed tool-use run can be messaged
 * (tmux's `list-sessions`).
 *
 * Not `listRuns` in `@agent/storage/runListing`: that is the history list, the
 * runs a user started themselves, with their records. This one is the live
 * session's view of every run, for an agent to address.
 */

// Third-party imports
import { HashMap, Effect, Predicate } from 'effect';

// Local imports
import { compareByNewestCreationTime } from '@shared/runs/runOrdering';
import type { RunId } from '@shared/schemas';
import {
  inRunTree,
  runViewOf,
  type RunView,
} from '@shared/session/sessionView';
import { SessionViewAccess } from '@shared/session/runHistory';
import { executed } from '@tools/core/result';

// Local file imports
import { formatListingLine } from '../executionFormatters';

/** The caller's session's runs, as the run asking (`caller`) relates to
 *  each. */
export const listExecutions = Effect.fn('listExecutions')(function* (
  caller: RunId,
  offset: number,
  limit: number,
) {
  const view = yield* (yield* SessionViewAccess).latest;
  const entries = [...HashMap.values(view.runs)].toSorted(
    compareByNewestCreationTime,
  );

  if (entries.length === 0) {
    return executed('No run history found.');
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
  const marks = (run: RunView): string => {
    const unread = run.queuedFollowUps.length;
    return [relationTo(run), unread > 0 ? `unread=${unread}` : undefined]
      .filter(Predicate.isNotUndefined)
      .join('  ');
  };

  // An offset past the end is an empty page that says so, as it is for a
  // conversation and a search: the listing is loaded whole, so the page
  // bounds only the text returned.
  const total = entries.length;
  const page = entries.slice(offset, offset + limit);
  if (page.length === 0) {
    return executed(
      `Executions (${total} in all): none at offset ${offset}. The last is at offset ${total - 1}.`,
    );
  }
  const end = offset + page.length;
  const more =
    end < total
      ? `\n(${total - end} more; use offset: ${end} to see next page)`
      : '';

  return executed(
    `Executions (showing ${offset + 1}–${end} of ${total}, most recent first):\n\n${page.map((run) => formatListingLine(run, marks(run))).join('\n')}${more}`,
  );
});
