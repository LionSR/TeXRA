/**
 * What a project resumes with nobody asking (`pendingWork`), read from a
 * listing a reopened project would build.
 *
 * Failure mode: a run the person stopped whose process exited before the
 * stop finished is listed as cut while it worked, so reopening the project
 * activates it, clears the Stop and sends the request they stopped again.
 */
import { describe, expect, it } from 'vitest';

import { pendingWork } from '../../src/effect/pendingWork.js';

import { runStart } from '@test/support/sessionRows';
import {
  CHILD,
  Log,
  local,
  ROOT,
  T,
  tail,
  viewOf,
} from '@test/shared/session/fanOutScenario';

/** A conversation activated and then left without an end, as a process
 *  that exited leaves it; with `stop`, a person's Stop is recorded first. */
function cutRun(log: Log, runId: typeof ROOT, { stop = false } = {}): void {
  log.emit(runId, T.root, {
    ...runStart(runId, { takesFollowUps: true }),
    parent: null,
  });
  log.emit(runId, T.root, { type: 'run.activate' });
  if (stop) log.emit(runId, T.root + 1, { type: 'run.stop', reason: 'user' });
}

describe('pending work', () => {
  it('leaves a run whose Stop lost its end to the person', () => {
    const log = new Log();
    cutRun(log, ROOT, { stop: true });
    cutRun(log, CHILD);
    const listing = viewOf([...log.events.map(tail), local([])]).listing;

    // Both are cut: no end, and no process holds either.
    expect(pendingWork(listing, T.rootDone).resumable).toEqual([CHILD]);
  });
});
