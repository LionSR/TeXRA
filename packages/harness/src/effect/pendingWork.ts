/**
 * What a project still has to do with nobody asking, read from its listing:
 * the runs {@link LocalSession.resumePending} resumes, and what it answers.
 */
import { HashMap } from 'effect';

import { isLoopDriven, type RunId } from '@shared/schemas';
import { continuesFromRows } from '@shared/session/runActions';
import {
  ancestorRuns,
  continuesAt,
  isHeld,
  isInterrupted,
  isLive,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';

import type { PendingWork } from './sessions.js';

/** The run a resume of `run`, which has not ended, goes through: the
 *  outermost one above it that has not ended either. A run reads what
 *  became of everything left under it as it resumes. */
function resumedThrough(view: SessionListing, run: RunView): RunView {
  let through = run;
  for (const above of ancestorRuns(view, run))
    if (above.standing.kind !== 'ended') through = above;
  return through;
}

/**
 * What the project's runs need at `now`. `resumable` are the runs to resume,
 * oldest first: no process drives them, and each was cut while it worked, has
 * a message to read, or has reached the time it goes on by itself. A run cut
 * under a conversation still open is resumed through that conversation, which
 * reads what became of it.
 *
 * What waits for a person is not counted: a run they stopped, a message held
 * back by that stop, and a conversation idle between turns. A request a run
 * asks a person is in its process's memory, so that run is still working.
 */
export function pendingWork(
  listing: SessionListing,
  now: number,
): PendingWork & { readonly resumable: readonly RunId[] } {
  const resumable = new Set<RunView>();
  let working = false;
  let nextAt: number | undefined;
  for (const run of HashMap.values(listing.runs)) {
    if (run.controlledElsewhere) continue;
    const at = continuesAt(run);
    if (at !== undefined && at > now && (nextAt === undefined || at < nextAt))
      nextAt = at;
    const ready =
      (at !== undefined && at <= now) ||
      run.queuedFollowUps.some(
        ({ due, interrupted }) => due === undefined && !interrupted,
      );
    if (isHeld(run)) {
      if (ready || isLive(run)) working = true;
      continue;
    }
    // An ended run continues only for something to read.
    const through =
      run.standing.kind === 'ended' ? run : resumedThrough(listing, run);
    // Only a message resumes an external agent's conversation.
    const goesOn =
      ready || (isInterrupted(run) && isLoopDriven(through.identity));
    if (goesOn && !isHeld(through) && continuesFromRows(through))
      resumable.add(through);
  }
  return {
    resumable: [...resumable]
      .toSorted((a, b) => a.createdAt - b.createdAt)
      .map(({ id }) => id),
    working,
    nextAt,
  };
}
