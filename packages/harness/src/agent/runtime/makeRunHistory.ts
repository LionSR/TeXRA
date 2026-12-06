/**
 * The run history over one session's log, and every run's cell: reads take
 * the run's history rows (`SessionLog.history`, never the display tail),
 * writes go through the session's one door (`SessionLog.transact`, done
 * once the view has applied them) or the job a cell was opened within, and
 * `applyRunRows` rebuilds the state on both paths.
 */
import {
  Effect,
  Iterable,
  Predicate,
  Result,
  SynchronizedRef,
  absurd,
} from 'effect';

import {
  type RunId,
  type SessionRow,
  type SessionRowDraft,
} from '@shared/schemas';
import { DatabaseAggregateClosed } from '@shared/session/database';
import {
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
  cancelRequestRows,
  isRunStateRow,
  RunHistoryInconsistent,
  type RunHistoryDraft,
  type RunState,
} from '@shared/session/runState';
import type { HistoryMessage } from '@shared/session/historyTurns';
import type { Alongside, Append } from '@shared/session/sessionEvents';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { formatWordList } from '@utils/text/stringUtils';
import {
  runHistoryRows,
  storedDraft,
  unpreparedHistory,
} from './providerMessages';
import type { ModelOrigin } from '@texra-ai/llm';

const isResponse = (row: RunHistoryDraft): boolean =>
  row.type === 'model.message' && row.payload.kind === 'response';

/** Rows that append to, or rewrite, the canonical history. */
const isMessageBearing = (row: RunHistoryDraft): boolean =>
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
 * Every place a `ModelOrigin` binding reaches a durable run history row. The
 * assertion reads these typed positions, never a recursive shape sniff, so an
 * `endpoint` key in tool output or a message body stays data, not a rejection.
 */
function rowOrigins(row: RunHistoryDraft): readonly ModelOrigin[] {
  if (row.type !== 'model.message') return [];
  const p = row.payload;
  switch (p.kind) {
    case 'attempt':
      return [p.origin];
    case 'accepted':
      return [p.operation.origin];
    case 'response': {
      const continuation = p.turn.continuation ?? null;
      return continuation === null
        ? [p.turn.requestedOrigin]
        : [p.turn.requestedOrigin, continuation.origin];
    }
    // These carry no origin: a new kind is placed here or above.
    case 'failed':
    case 'cancelled':
    case 'handed-down':
    case 'append':
      return [];
    default:
      return absurd(p);
  }
}

/**
 * Every `deployment.endpoint` reaching a run history row carries no userinfo,
 * query string or fragment (`EndpointSchema`'s rule, restated loudly where
 * a row becomes permanent); a non-URL is refused the same way. Returns what
 * the rejection may say: scheme, host and path, and the names of the parts
 * that violated it, never the endpoint the check keeps out of durable state.
 */
function unsafeEndpoint(origin: ModelOrigin): string | null {
  const { endpoint } = origin.deployment;
  const url = URL.parse(endpoint);
  if (url === null) return 'the endpoint is not a URL';
  const violations = [
    url.username !== '' || url.password !== '' ? 'userinfo' : null,
    endpoint.includes('?') ? 'a query string' : null,
    endpoint.includes('#') ? 'a fragment' : null,
  ].filter(Predicate.isNotNull);
  return violations.length === 0
    ? null
    : `${url.protocol}//${url.host}${url.pathname} carries ${formatWordList(violations, 'and')}`;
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

/** Committed history rows applied to `state`, their turns read back first. */
const applyStored = (state: RunState | null, rows: readonly SessionRow[]) =>
  Result.flatMap(runHistoryRows(rows), (live) => applyRunRows(state, live));

/** `load`'s answer for a run's applied rows, which a resume shares. */
const loaded = Effect.fn('RunHistory.loaded')(function* (
  run: RunId,
  applied: ReturnType<typeof applyRunRows>,
  prepared = true,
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

/** No registration. */
const none: Effect.Effect<readonly SessionRowDraft[]> = Effect.succeed([]);

/** One checked batch, committed in the job `within` names or in the
 *  session's own (`sessionLog`). */
const commit = Effect.fn('RunCell.commit')(function* (
  sessionLog: Pick<SessionLogShape, 'transact'>,
  run: RunId,
  state: RunState,
  rows: readonly RunHistoryDraft[],
  registration: Effect.Effect<readonly SessionRowDraft[]>,
  alongside: Alongside,
  within: Append | undefined,
) {
  const violation = contractViolation(run, rows);
  if (violation !== null) return yield* broken(violation);
  for (const row of rows)
    for (const unsafe of rowOrigins(row).map(unsafeEndpoint))
      if (unsafe !== null)
        return yield* new RunHistoryRefused({
          runId: run,
          detail: `a ${row.type} origin is not a scheme, host and path alone: ${unsafe}`,
        });
  // Converted before the job: a row this build cannot store is refused
  // with its reason, nothing written.
  const drafts = Result.all(Iterable.map(rows, storedDraft));
  if (Result.isFailure(drafts))
    return yield* new RunHistoryRefused({
      reason: 'inconsistent',
      runId: run,
      detail: drafts.failure.detail,
      cause: drafts.failure,
    });
  const target = run;
  const job = Effect.fn('job')(function* (append: Append) {
    // Decided in the job, so it reads what the jobs before it left.
    // The store refuses a `run.start` anywhere but a run's first row.
    const born = yield* registration;
    const stray = born.find((row) => row.aggregateId !== target);
    if (stray !== undefined)
      return yield* broken(`a registration targets ${stray.aggregateId}`);
    const beside = yield* alongside;
    const written = yield* runStateAppend(append)([...born, ...drafts.success]);
    yield* append(beside);
    // `load`'s answer with the batch in, at the commits the publisher
    // assigned: the state the run continues from. A batch `load` cannot
    // apply fails the job, so nothing is written that no run could read
    // again. A delivery its results do not match is the writer's own
    // batch: a defect.
    const batch = applyStored(state, written.filter(isRunStateRow));
    if (
      Result.isFailure(batch) &&
      batch.failure.reason === 'mismatched-delivery'
    )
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
  return yield* (
    within === undefined
      ? sessionLog.transact((tx) => job(tx.append))
      : job(within)
  ).pipe(notOwner(run));
});

/**
 * One session's run history over its log (`SessionLog`): every row it
 * commits goes through the session's one door, a resume's decision inside
 * the transaction that activates it.
 */
export function makeRunHistory(
  sessionLog: Pick<SessionLogShape, 'transact' | 'history'>,
): RunHistory['Service'] {
  const stored = (run: RunId, through?: number) =>
    sessionLog.history(run, 1, through);

  /** `load`, and a read inside a job (`prepared` false: a batch that
   *  changes the history is checked from where it changes). The store
   *  reads no row past `through`. */
  const read = (run: RunId, through?: number, prepared = true) =>
    Effect.flatMap(stored(run, through), (rows) =>
      loaded(run, applyStored(null, rows), prepared),
    );
  const load = Effect.fn('RunHistory.load')((run: RunId, through?: number) =>
    read(run, through),
  );

  /**
   * A resume's one transaction, over one read: the cancellation of every
   * request a dead process left waiting on a person, so no surface outlives
   * the process that asked and the call or turn that asked asks again, then
   * the activation's rows. The cancellations come first: a decision before
   * the activation is not one its owner was given. A request the
   * activation's own rows decide (a person's answer held for this resume)
   * is not cancelled: its decision lands behind the activation, for the
   * owner it starts.
   */
  const activate = <E>(
    run: RunId,
    activation: (
      state: RunState | null,
    ) => Effect.Effect<readonly SessionRowDraft[], E>,
  ) =>
    sessionLog
      .transact((tx) =>
        Effect.gen(function* () {
          const before = yield* loaded(
            run,
            applyStored(null, yield* stored(run)),
          );
          const opening = yield* activation(before);
          const answered = new Set(
            opening.flatMap((row) =>
              row.type === 'request.decided' ? [row.requestId] : [],
            ),
          );
          const cancels = cancelRequestRows(
            run,
            before,
            'The process that asked exited.',
          ).filter(({ requestId }) => !answered.has(requestId));
          const rows: readonly SessionRowDraft[] = [...cancels, ...opening];
          const written =
            rows.length === 0 ? [] : yield* runStateAppend(tx.append)(rows);
          const history = written.filter(isRunStateRow);
          return yield* loaded(run, applyStored(before, history));
        }),
      )
      .pipe(notOwner(run));

  const open = Effect.fn('RunHistory.open')(function* <E>(
    run: RunId,
    opening?: RunOpening<E>,
  ) {
    const within =
      opening !== undefined && 'within' in opening ? opening.within : undefined;
    const seeded =
      (opening !== undefined && 'activation' in opening
        ? yield* activate(run, opening.activation)
        : yield* read(run, undefined, within === undefined)) ??
      freshRunState(0);
    const ref = yield* SynchronizedRef.make(seeded);
    // The first append's.
    let registration =
      opening !== undefined && 'registration' in opening
        ? opening.registration
        : none;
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
            within,
          ).pipe(Effect.tap(() => Effect.sync(() => (registration = none)))),
        ).pipe(Effect.uninterruptible),
      refresh: SynchronizedRef.updateAndGetEffect(ref, () =>
        Effect.flatMap(load(run), (state) =>
          state === null
            ? Effect.die(new Error(`Run ${run} lost its rows.`))
            : Effect.succeed(state),
        ),
      ).pipe(Effect.uninterruptible),
    };
    return cell;
  });

  return { load, open };
}
