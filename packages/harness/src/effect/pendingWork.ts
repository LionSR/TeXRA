/**
 * What a project still has to do with nobody asking, read from its listing:
 * the runs {@link LocalSession.resumePending} and
 * {@link LocalSession.continueWaiting} resume, and what they answer.
 */
import { HashMap } from 'effect';

import { isLoopDriven, type RunId } from '@shared/schemas';
import { continuesFromRows } from '@shared/session/runActions';
import {
  ancestorRuns,
  isHeld,
  isInterrupted,
  type RunView,
  type SessionListing,
  unattendedWork,
  wasStopped,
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

const oldestFirst = (runs: Iterable<RunView>): readonly RunId[] =>
  [...runs].toSorted((a, b) => a.createdAt - b.createdAt).map(({ id }) => id);

/**
 * What the project's runs need at `now` (`unattendedWork`), for the runs no
 * process drives, oldest first. `resumable` has something to do now: each
 * was cut while it worked, has a message to read, or has reached the time it
 * goes on by itself. A run cut under a conversation still open is resumed
 * through that conversation, which reads what became of it. `waiting` are
 * the conversations between turns that go on by themselves at a time still
 * to come, which a process that stays up keeps waiting for it.
 *
 * What waits for a person is not counted: a run they stopped, a message held
 * back by that stop, and a conversation idle between turns. A request a run
 * asks a person is in its process's memory, so that run is still working.
 */
export function pendingWork(
  listing: SessionListing,
  now: number,
): PendingWork & {
  readonly resumable: readonly RunId[];
  readonly waiting: readonly RunId[];
} {
  const resumable = new Set<RunView>();
  const waiting: RunView[] = [];
  let working = false;
  let nextAt: number | undefined;
  for (const run of HashMap.values(listing.runs)) {
    if (run.controlledElsewhere) continue;
    const work = unattendedWork(run, now);
    if (typeof work === 'number' && (nextAt === undefined || work < nextAt))
      nextAt = work;
    if (isHeld(run)) {
      if (work === 'now') working = true;
      continue;
    }
    // An ended run continues only for something to read.
    const through =
      run.standing.kind === 'ended' ? run : resumedThrough(listing, run);
    // A run whose process exited before its Stop finished waits for the
    // person, as one whose Stop finished does: an activation would clear
    // that Stop and send the request it was stopped on again. Its own
    // input still wakes it, by the input rule (`needsWake`), which lets a
    // message sent after the Stop through; a run under it does not.
    const stopped = wasStopped(through);
    const woken = work === 'now' && (through === run || !stopped);
    // Only a message resumes an external agent's conversation.
    const cut =
      isInterrupted(run) &&
      !stopped &&
      !wasStopped(run) &&
      isLoopDriven(through.identity);
    if (woken || cut) {
      if (!isHeld(through) && continuesFromRows(through))
        resumable.add(through);
    } else if (
      typeof work === 'number' &&
      run.standing.kind === 'waiting' &&
      continuesFromRows(run)
    )
      waiting.push(run);
  }
  return {
    resumable: oldestFirst(resumable),
    waiting: oldestFirst(waiting),
    working,
    nextAt,
  };
}
