/**
 * What a project resumes with nobody asking (`pendingWork`), read from a
 * listing a reopened project would build.
 *
 * Failure mode: a run the person stopped whose process exited before the
 * stop finished is listed as cut while it worked, so reopening the project
 * activates it, clears the Stop and sends the request they stopped again.
 */
import { describe, expect, it } from 'vitest';

import type { RunId } from '@shared/schemas';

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

/** What a reopened project would resume of a conversation left without an
 *  end, as a process that exited leaves it, with a child cut under it:
 *  `stop` records a person's Stop of the conversation first, and
 *  `betweenTurns` has that Stop reach it waiting for input rather than
 *  mid-turn. */
function resumableOf({
  stop = false,
  betweenTurns = false,
} = {}): readonly RunId[] {
  const log = new Log();
  log.emit(ROOT, T.root, {
    ...runStart(ROOT, { takesFollowUps: true }),
    parent: null,
  });
  log.emit(ROOT, T.root, { type: 'run.activate' });
  if (betweenTurns)
    log.emit(ROOT, T.root + 1, {
      type: 'run.position',
      payload: { at: 'waiting', turn: 1 },
    });
  if (stop) log.emit(ROOT, T.root + 2, { type: 'run.stop', reason: 'user' });
  log.emit(CHILD, T.child, {
    ...runStart(CHILD, { takesFollowUps: true }),
    parent: log.parent(ROOT),
  });
  log.emit(CHILD, T.child, { type: 'run.activate' });
  const listing = viewOf([...log.events.map(tail), local([])]).listing;
  return pendingWork(listing, T.rootDone).resumable;
}

describe('pending work', () => {
  it('leaves a run whose Stop lost its end to the person', () => {
    // Cut while it worked, with no Stop: the child resumes through it.
    expect(resumableOf()).toEqual([ROOT]);
    // Stopped mid-turn, and stopped between turns: neither it nor the run
    // cut under it is resumed, because an activation would clear the Stop.
    expect(resumableOf({ stop: true })).toEqual([]);
    expect(resumableOf({ stop: true, betweenTurns: true })).toEqual([]);
  });
});
