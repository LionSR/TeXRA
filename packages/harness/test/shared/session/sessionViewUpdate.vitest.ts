// The session view's updater over a recorded fan-out session: a background
// script root, one child agent run with a grandchild of its own, a background
// process run. The scenario (`fanOutScenario.ts`) is the commit-ordered event
// log a publisher would replay; every assertion compares the view to what the
// shared projections it must reproduce say, so the two can never drift.

import { describe, expect, it } from 'vitest';

import { Result, Schema } from 'effect';

import { runViewOf } from '@shared/session/sessionView';
import {
  isHeld,
  isInterrupted,
  needsUser,
  type RunId,
  RunIdSchema,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  EMPTY_USAGE,
  type SessionRow,
  SessionRowSchema,
} from '@shared/schemas';
import { countChild, emptyRollup } from '@shared/session/sessionView';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';

import { applyRunRows } from '@shared/session/runState';

import { runStart, toolUseTurn } from '@test/support/sessionRows';
import {
  CHILD,
  GRANDCHILD,
  Log,
  ALL_RUNS,
  PROCESS,
  ROOT,
  T,
  buildScenario,
  local,
  tail,
  viewOf,
} from '@test/shared/session/fanOutScenario';

function runView(view: SessionView, id: RunId): RunView {
  const found = runViewOf(view.listing, id);
  if (!found) throw new Error(`run ${id} missing from the view`);
  return found;
}

const alive = local(ALL_RUNS);
const nobody = local([]);

describe('session view update', () => {
  const scenario = buildScenario();

  it('keeps the previous run’s ancestry, spending and late events out of its replacement', () => {
    const log = new Log();
    const updater = makeSessionViewUpdater();
    log.emit(ROOT, 0, { ...runStart(ROOT), parent: null });
    log.emit(CHILD, 1, { ...runStart(CHILD), parent: log.parent(ROOT) });
    log.emit(GRANDCHILD, 2, {
      ...runStart(GRANDCHILD),
      parent: log.parent(CHILD),
      maxCostUsd: 1,
    });
    log.emit(GRANDCHILD, 3, {
      type: 'usage',
      usage: { ...EMPTY_USAGE, cost: 1 },
    });
    const old = updater.apply(log.events.map(tail)).view;
    expect(old.listing.atCap.has(GRANDCHILD)).toBe(true);
    const ended = log.emit(GRANDCHILD, 4, {
      type: 'run.end',
      outcome: 'completed',
    });
    const removed = log.emit(GRANDCHILD, 5, {
      type: 'run.removed',
      runIds: [GRANDCHILD],
    });
    const replacement = log.emit(GRANDCHILD, 6, {
      ...runStart(GRANDCHILD),
      parent: null,
    });
    const latest = updater.apply([tail(removed), tail(replacement)]).view;
    expect(runView(latest, ROOT).rollup.open).toBe(1);
    expect(runView(latest, CHILD).rollup.open).toBe(0);
    expect(runView(old, ROOT).rollup.open).toBe(2);
    expect(latest.listing.atCap.has(GRANDCHILD)).toBe(false);
    expect(
      runView(updater.apply(tail(ended)).view, GRANDCHILD).standing.kind,
    ).not.toBe('ended');
    expect(old.listing.atCap.has(GRANDCHILD)).toBe(true);
  });

  it('asks only the client that can answer a held run’s question', () => {
    const updater = makeSessionViewUpdater();
    const held = local(ALL_RUNS, scenario.requests);
    const withOwner = updater.apply([...scenario.pending, held]).view;
    expect(isHeld(runView(withOwner, CHILD))).toBe(true);
    expect(runView(withOwner, CHILD).asking).toBe('own');
    expect(runView(withOwner, ROOT).asking).toBe('descendant');
    expect(isHeld(runView(withOwner, ROOT))).toBe(true);
    // The path to the decision is forced open.
    expect(needsUser(runView(withOwner, ROOT))).toBe(true);
    expect(withOwner.listing.requests.map((r) => r.requestId)).toStrictEqual([
      'req-1',
    ]);
    // The root's script started the child, so its stage lists the child and
    // what is under it; what the child started itself is counted by kind.
    expect(runView(withOwner, ROOT).rollup).toMatchObject({
      agents: 2,
      dispatched: { running: 0, kinds: { agent: 0, process: 0, script: 0 } },
    });
    expect(runView(withOwner, CHILD).rollup.dispatched).toMatchObject({
      kinds: { agent: 1 },
      outcomes: { completed: 1 },
    });

    // Control can move without any change to the process's pending requests.
    const peer = updater.apply({ ...held, controlledElsewhere: [ROOT] }).view;
    expect(peer.listing.local.get(CHILD)).toBe(true);
    expect(peer.listing.requests).toHaveLength(0);
    expect(runView(peer, CHILD).asking).toBe('none');
    expect(needsUser(runView(peer, ROOT))).toBe(false);
    expect(peer.listing.rollup.waiting).toBe(0);
    const returned = updater.apply(held).view;
    expect(returned.listing.requests).toStrictEqual(withOwner.listing.requests);
    expect(runView(returned, ROOT).asking).toBe('descendant');
    expect(returned.listing.rollup.waiting).toBe(1);

    // The same log with nobody holding the owner: every in-flight run is
    // interrupted, never waiting. Nothing waits on a person (no process
    // lists a request), and the interrupted path is forced open too.
    const interrupted = viewOf([...scenario.pending, nobody]);
    const child = runView(interrupted, CHILD);
    expect(isInterrupted(child)).toBe(true);
    expect(child.asking).toBe('none');
    expect(isInterrupted(runView(interrupted, ROOT))).toBe(true);
    expect(needsUser(runView(interrupted, ROOT))).toBe(true);
    expect(interrupted.listing.requests).toHaveLength(0);
    // A run with only its run.start (its process died before the first
    // activation) is non-terminal and ownerless: interrupted, and resumable.
    expect(isInterrupted(runView(interrupted, PROCESS))).toBe(true);
    expect(isHeld(runView(withOwner, PROCESS))).toBe(true);
    // Each interrupted run waits on the user to resume it.
    expect(interrupted.listing.rollup).toStrictEqual({
      running: 0,
      waiting: 3,
    });
  });

  // A process that exits writes nothing for its runs, so a conversation
  // left idle between turns is found with no holder at every restart:
  // nothing of it was in flight, and its next message continues it.
  it('reads an idle run nobody holds as waiting, not interrupted', () => {
    const log = new Log();
    log.emit(ROOT, T.root, {
      type: 'run.start',
      maxCostUsd: null,
      identity: { kind: 'agent', agent: 'custom:search' },
      parent: null,
      provenance: null,
      takesFollowUps: true,
    });
    log.emit(ROOT, T.root, { type: 'run.activate' });
    log.emit(ROOT, T.root + 1, {
      type: 'run.position',
      payload: { at: 'waiting', turn: 1 },
    });
    const view = viewOf([...log.events.map(tail), nobody]);
    const idle = runView(view, ROOT);
    expect(idle.standing).toStrictEqual({ kind: 'waiting', held: false });
    expect(isInterrupted(idle)).toBe(false);
    expect(needsUser(idle)).toBe(false);
    expect(view.listing.rollup.waiting).toBe(0);
    // As a child it has delivered its turn: a parent does not count it running.
    const rollup = emptyRollup();
    countChild(rollup, idle, 1);
    expect(rollup).toMatchObject({
      open: 1,
      waiting: 0,
      dispatched: { running: 0, kinds: { agent: 1 } },
    });
    // Held here and idle, it is not running in the session's count either:
    // the rail and the task pill read the same count as a parent's rollup.
    const held = viewOf([...log.events.map(tail), alive]);
    expect(isHeld(runView(held, ROOT))).toBe(true);
    expect(held.listing.rollup).toStrictEqual({
      running: 0,
      waiting: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// The run-state fold: the sibling of `fold` that produces what the loop
// continues from. Rows are built through `SessionRowSchema`, the boundary
// that runs in production; nothing here reaches an arm schema directly.
// ---------------------------------------------------------------------------

const RUN_HISTORY_RUN = Schema.decodeUnknownSync(RunIdSchema)('ab12cd');
const RUN_HISTORY_AGGREGATE = RUN_HISTORY_RUN;
const toolTurn = toolUseTurn(RUN_HISTORY_RUN);
/** Where the loop stands: its first position opens the run. */
const position = (at: string, turn: number) => ({
  type: 'run.position',
  payload: { at, turn },
});

const readRow = Schema.decodeUnknownSync(SessionRowSchema);
/** One committed row, read through the production boundary. */
const runHistoryRow = (
  commit: number,
  draft: Record<string, unknown>,
): SessionRow =>
  readRow({
    aggregateId: RUN_HISTORY_AGGREGATE,
    ...draft,
    seq: commit,
    commit,
    at: 0,
  });

/** The whole life of one tool-use turn, commit by commit. */
const TURN_ROWS: readonly SessionRow[] = [
  toolTurn.append,
  position('turn.ready', 0),
  toolTurn.response,
  toolTurn.intent,
  toolTurn.result('call-a'),
  toolTurn.result('call-b'),
  toolTurn.delivery,
  {
    type: 'run.position',
    payload: {
      at: 'waiting',
      turn: 1,
    },
  },
].map((draft, index) => runHistoryRow(index + 1, draft));

const through = (count: number, ...extra: Record<string, unknown>[]) =>
  applyRunRows(null, [
    ...TURN_ROWS.slice(0, count),
    ...extra.map((draft, index) => runHistoryRow(count + index + 1, draft)),
  ]);

const stateOf = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};
const detailOf = <A>(result: Result.Result<A, { detail: string }>): string =>
  Result.isFailure(result) ? result.failure.detail : 'success';

describe('applyRunRows', () => {
  it('delivers the paid assistant turn once', () => {
    const state = stateOf(through(8));
    expect(state?.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
    ]);
    expect(state?.pendingResponse).toBeNull();
    // Incremental and cold folds are the same computation.
    const half = stateOf(applyRunRows(null, TURN_ROWS.slice(0, 5)));
    expect(stateOf(applyRunRows(half, TURN_ROWS.slice(5)))).toEqual(state);
  });

  it.each([
    [
      // A call settles once.
      'call-a already has a result',
      () => through(5, toolTurn.result('call-a')),
    ],
  ])('refuses loudly: %s', (detail, run) => {
    expect(detailOf(run())).toBe(detail);
  });

  // A `submit_output` a script issued is the run's structured output, read
  // off the same settlement as a direct call's: under codemode the model
  // submits from inside its script, and losing it would leave the run with
  // no output and a latch that refuses a second submission.
  it('folds a structured output a script submitted', () => {
    const state = stateOf(
      through(
        3,
        {
          type: 'script.call',
          payload: {
            scriptCallId: 'call-a',
            seq: 0,
            callId: 'call-a/0',
            toolName: 'submit_output',
            input: {},
            logId: 'log-s0',
            stageId: 'stage-s',
            section: null,
          },
        },
        toolTurn.result('call-a/0', {
          result: {
            status: 'executed',
            output: 'ok',
            value: { a: 1 },
            submitsOutput: true,
          },
        }),
      ),
    );
    expect(state?.structured).toEqual({ value: { a: 1 } });
  });
});
