/**
 * What a project still has to do with nobody asking ({@link pendingWork}):
 * what a host reads whose process can end at any time and that starts it
 * again itself, such as a Durable Object, whose alarm does, or a scheduled job.
 */
import { HashMap } from 'effect';

import { isLoopDriven, type RunId } from '@shared/schemas';

import { continuesFromRows } from './runActions';
import {
  ancestorRuns,
  continuesAt,
  isHeld,
  isInterrupted,
  isLive,
  type RunView,
  type SessionListing,
} from './sessionView';

/** What {@link pendingWork} answers. */
export interface PendingWork {
  /** Runs to resume now, oldest first. No process drives them, and each was
   *  cut while it worked, has a message to read, or has reached the time it
   *  goes on by itself. A run cut under a conversation still open is resumed
   *  through that conversation, which reads what became of it. */
  readonly resumable: readonly RunId[];
  /** A run works in this process, which ending would cut. */
  readonly working: boolean;
  /** When the next run goes on by itself, in epoch milliseconds: a note it
   *  wrote itself for later (`wake`), or a turn to send again. Undefined
   *  when none waits for a time after `now`. */
  readonly nextAt: number | undefined;
}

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
 * What the project's runs need at `now` with nobody asking, from its
 * listing. A host resumes the `resumable` ones, keeps its process while
 * `working`, and otherwise may end it until `nextAt`:
 *
 * ```ts
 * const read = () => pendingWork(session.view.current().listing, Date.now());
 * for (const id of read().resumable)
 *   yield* session.resume(id, { interactive: true });
 * const { working, nextAt } = read();
 * ```
 *
 * What waits for a person is not counted: a run they stopped, a message held
 * back by that stop, and a conversation idle between turns. A request a run
 * asks a person is in its process's memory, so that run is still working.
 */
export function pendingWork(listing: SessionListing, now: number): PendingWork {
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
