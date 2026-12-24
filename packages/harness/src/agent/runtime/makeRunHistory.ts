/**
 * The run history over one session's log, and every run's cell: reads take
 * the run's history rows (`SessionLog.rows`, never the display tail),
 * writes go through the session's one door (`SessionLog.transact`, done
 * once the view has applied them), and
 * `applyRunRows` rebuilds the state on both paths.
 */
import { Effect, Result, Schema, SynchronizedRef } from 'effect';

import {
  ContextEditPayloadSchema,
  ModelMessagePayloadSchema,
  type RunId,
  type SessionRow,
  type SessionRowDraft,
  type HistoryMessage,
} from '@shared/schemas';
import { DatabaseAggregateClosed } from '@shared/session/database';
import {
  type RunBatch,
  type RunCell,
  type RunHistory,
  RunHistoryRefused,
  type RunOpening,
  runWriteError,
  runStateAppend,
} from '@shared/session/runHistory';
import {
  applyRunRows,
  freshRunState,
  isRunStateRow,
  RUN_STATE_ROW_TYPES,
  RunHistoryInconsistent,
  type RunHistoryDraft,
  type RunState,
} from '@shared/session/runState';
import type { Alongside, Append } from '@shared/session/sessionEvents';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { unpreparedHistory } from './providerMessages';

const isResponse = (row: RunHistoryDraft): boolean =>
  row.type === 'model.message' && row.payload.kind === 'response';

/** Rows that append to, or rewrite, the canonical history. */
const isMessageBearing = (row: RunHistoryDraft | SessionRow): boolean =>
  row.type === 'context.edit' ||
  (row.type === 'model.message' &&
    (row.payload.kind === 'append' || row.payload.kind === 'response'));

/**
 * The first violated precondition of `RunCell.append` that only the batch
 * shows, or null. Which row may follow which, a delivery's tool group
 * included, is checked by the row handlers (`applyRunRows`), which
 * `commit`'s job runs the stored batch through before it commits.
 */
function contractViolation(
  run: RunId,
  rows: readonly RunHistoryDraft[],
): string | null {
  const aggregate = run;
  // A row naming another aggregate would reach the live state and be
  // invisible to a reload, which reads the run's aggregate.
  const foreign = rows.find((row) => row.aggregateId !== aggregate);
  if (foreign !== undefined) {
    return `a ${foreign.type} targets ${foreign.aggregateId}, not ${aggregate}`;
  }
  const hasResponse = rows.some(isResponse);
  for (const [index, row] of rows.entries()) {
    if (row.type !== 'context.edit') continue;
    const next = rows[index + 1];
    if (hasResponse && (next === undefined || !isResponse(next))) {
      return 'a context.edit is not immediately followed by the response that used it';
    }
    // `range` indexes the history the batch starts from, so no earlier row
    // of the batch may have shifted it.
    if (rows.slice(0, index).some(isMessageBearing)) {
      return 'a context.edit is not the first message-bearing row of its batch';
    }
  }
  return null;
}

/**
 * The prepared-history rules over `history` from message `from` on: they
 * are between neighbours, so a suffix starting on a checked message, never
 * on a tool group, re-checks every pair past it; a rejection's detail is still
 * the whole parse's, whose indices name the whole history.
 */
const unprepared = (
  runId: RunId,
  history: readonly HistoryMessage[],
  from = 0,
): RunHistoryRefused | null => {
  let start = Math.max(0, from - 1);
  if (start > 0 && history[start]?.role === 'tool') start -= 1;
  if (unpreparedHistory(history.slice(start)) === null) return null;
  return new RunHistoryRefused({
    reason: 'unprepared-history',
    runId,
    detail: unpreparedHistory(history) ?? `history from message ${start}`,
  });
};

/** A closed aggregate's rejection, worded by `runWriteError`; any other rollback
 *  stays the write failure it is. */
const notOwner =
  (runId: RunId) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<
    A,
    Exclude<E, DatabaseAggregateClosed> | RunHistoryRefused,
    R
  > =>
    Effect.mapError(effect, (failure) =>
      failure instanceof DatabaseAggregateClosed
        ? runWriteError(runId, failure)
        : // cast: the instanceof test above ruled the rejection out.
          (failure as Exclude<E, DatabaseAggregateClosed>),
    );

/** The rejection of rows that cannot be applied. */
const inconsistent = (runId: RunId, cause: RunHistoryInconsistent) =>
  new RunHistoryRefused({
    reason: 'inconsistent',
    runId,
    detail: cause.detail,
    cause,
  });

/** `load`'s answer for a run's applied rows, which a resume shares. */
const loaded = Effect.fn('RunHistory.loaded')(function* (
  run: RunId,
  applied: ReturnType<typeof applyRunRows>,
  prepared: boolean = true,
): Effect.fn.Return<RunState | null, RunHistoryRefused> {
  if (Result.isFailure(applied))
    return yield* inconsistent(run, applied.failure);
  const state = applied.success;
  // A run's input changes no state; a request before its opening leaves
  // an unopened state (`at` null), which the row handlers let through only
  // with no run history row in it.
  if (state === null) return null;
  if (prepared && state.messages.length > 0) {
    const rejection = unprepared(run, state.messages);
    if (rejection !== null) return yield* rejection;
  }
  return state;
});

/** A batch this module refuses to commit: its caller's defect. */
const broken = (detail: string) =>
  Effect.die(new Error(`RunCell.append contract: ${detail}`));

/** The rows that carry what a provider or a binding produced. */
const readPayload: Partial<
  Record<
    RunHistoryDraft['type'],
    (payload: unknown) => Effect.Effect<unknown, Schema.SchemaError>
  >
> = {
  'context.edit': Schema.decodeUnknownEffect(ContextEditPayloadSchema),
  'model.message': Schema.decodeUnknownEffect(ModelMessagePayloadSchema),
};

/** Check the batch before writing any of it. */
const prepare = Effect.fnUntraced(function* (
  run: RunId,
  rows: readonly RunHistoryDraft[],
) {
  const violation = contractViolation(run, rows);
  if (violation !== null) return yield* broken(violation);
  // The store takes a draft it cannot read as a defect. What a provider or
  // a binding produced (an origin whose endpoint carries a credential) is a
  // typed rejection instead.
  for (const row of rows) {
    const read = readPayload[row.type];
    if (read === undefined || !('payload' in row)) continue;
    yield* Effect.mapError(
      read(row.payload),
      ({ message }) =>
        new RunHistoryRefused({
          runId: run,
          detail: `a ${row.type} row cannot be stored: ${message}`,
        }),
    );
  }
  return rows;
});

/** One checked batch, committed with its registration on the first write. */
const commit = Effect.fn('RunCell.commit')(function* (
  sessionLog: Pick<SessionLogShape, 'transact'>,
  run: RunId,
  state: RunState,
  input: RunBatch,
  registration: readonly SessionRowDraft[] | undefined,
  alongside: Alongside,
) {
  const stray = registration?.find((row) => row.aggregateId !== run);
  if (stray !== undefined)
    return yield* broken(`a registration targets ${stray.aggregateId}`);
  // Keep the check outside the transaction unless the rows depend on
  // a read that must see the same commit as the write.
  const ready = Effect.isEffect(input)
    ? Effect.flatMap(input, (rows) => prepare(run, rows))
    : Effect.succeed(yield* prepare(run, input));
  const job = Effect.fnUntraced(function* (append: Append) {
    const rows = yield* ready;
    const beside = yield* alongside;
    const written = yield* runStateAppend(append)(
      registration === undefined ? rows : [...registration, ...rows],
    );
    yield* append(beside);
    // `load`'s answer with the batch in, at the commits the publisher
    // assigned: the state the run continues from. A batch `load` cannot
    // apply fails the job, so nothing is written that no run could read
    // again. A delivery its results do not match is the writer's own
    // batch: a defect.
    const batch = applyRunRows(state, written.filter(isRunStateRow));
    if (Result.isFailure(batch) && batch.failure.mismatchedDelivery)
      return yield* broken(batch.failure.detail);
    const after = yield* loaded(run, batch, false);
    if (after === null) return yield* broken('its batch left no run state');
    // The history `load` checks with `PreparedHistorySchema`, checked here
    // from where the batch changes it (an edit's range start, else the
    // already-checked history's end); re-checking all is quadratic.
    if (rows.some(isMessageBearing) && after.messages.length > 0) {
      const edit = rows.find((row) => row.type === 'context.edit');
      const held = state.messages.length;
      const kept =
        edit?.type !== 'context.edit'
          ? held
          : edit.payload.cause === 'fork'
            ? 0
            : Math.min(edit.payload.range.from, held);
      const rejection = unprepared(run, after.messages, kept);
      if (rejection !== null) return yield* rejection;
    }
    return after;
  }, Effect.scoped);
  // A target no longer held open refuses the write, nothing written.
  return yield* sessionLog.transact(job).pipe(notOwner(run));
});

/**
 * One session's run history over its log (`SessionLog`): every row it
 * commits goes through the session's one door, a resume's decision inside
 * the transaction that activates it.
 */
export function makeRunHistory(
  sessionLog: Pick<SessionLogShape, 'transact' | 'rows' | 'facts'>,
  /** Whether a stop or the session's close has this run. */
  stopping: (id: RunId) => Effect.Effect<boolean>,
): RunHistory['Service'] {
  const load = Effect.fn('RunHistory.load')((run: RunId, through?: number) =>
    Effect.flatMap(sessionLog.rows(run, RUN_STATE_ROW_TYPES, through), (rows) =>
      loaded(run, applyRunRows(null, rows)),
    ),
  );

  const open = Effect.fn('RunHistory.open')(function* <E>(
    run: RunId,
    opening?: RunOpening<E>,
  ) {
    // A registration starts a new history. The store enforces that its
    // run.start is the first row when the opening batch commits.
    let registration: readonly SessionRowDraft[] | undefined;
    let state: RunState | null;
    if (opening === undefined) state = yield* load(run);
    else if ('activation' in opening) {
      // A resume keeps the stored configuration. An activation cannot
      // change the messages already checked by load.
      state = yield* sessionLog
        .transact((append) =>
          Effect.gen(function* () {
            // Opening can reach this transaction with interruption masked.
            // A Stop that already claimed the fiber must survive this read.
            if (yield* stopping(run)) return yield* Effect.interrupt;
            const before = yield* load(run);
            yield* opening.activation(before);
            const claimed = opening.claim ? yield* opening.claim : [];
            const written = yield* runStateAppend(append)([
              { type: 'run.activate', aggregateId: run },
              ...claimed,
            ]);
            return yield* loaded(
              run,
              applyRunRows(
                before ?? freshRunState(0),
                written.filter(isRunStateRow),
              ),
              false,
            );
          }),
        )
        .pipe(notOwner(run));
    } else {
      registration = opening.registration;
      state = null;
    }
    const seeded = state ?? freshRunState(0);
    const ref = yield* SynchronizedRef.make(seeded);
    const cell: RunCell = {
      runId: run,
      current: SynchronizedRef.get(ref),
      opened: seeded,
      // A SynchronizedRef: the loop, the invoker and a barrier call run on
      // one fiber, but a parallel partition finishes its calls on sibling
      // fibers, and each call's result must apply on top of the one before.
      append: (rows, alongside = Effect.succeed([])) =>
        SynchronizedRef.updateAndGetEffect(ref, (state) =>
          commit(
            sessionLog,
            run,
            state,
            typeof rows === 'function' ? rows(state) : rows,
            registration,
            alongside,
          ).pipe(
            Effect.tap(() => Effect.sync(() => (registration = undefined))),
          ),
        ).pipe(Effect.uninterruptible),
    };
    return cell;
  });

  return { load, open };
}
