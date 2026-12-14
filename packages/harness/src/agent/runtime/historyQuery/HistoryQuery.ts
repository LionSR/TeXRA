/**
 * A session's history query store: the model's SQL runs against a separate
 * in-memory database that holds the session's runs, as the view has them,
 * and their call facts (each model request and each tool call), all as of
 * the first view that applied the commit the query was asked at. The tables
 * are `views.ts`'s, each cell filled from a decoded value, so nothing a
 * statement names reaches the session database or a stored row's encoding.
 *
 * The store is a child process (`childSource.ts`), started on the first
 * query and closed with the session's scope. Each query first feeds it the
 * rows each run committed since the last one. Queries run one at a time; a
 * query past its deadline, or one whose caller is interrupted, kills the
 * process, and the next query rebuilds the store from the start.
 */
import {
  Array as Arr,
  Context,
  Effect,
  Schema,
  type Scope,
  ScopedRef,
  Semaphore,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { withLogChannel } from '@logger/effectLog';
import {
  readsSkipped,
  type CommitOrdinal,
  type DispatchFacts,
  type FinishedToolResult,
  type InvocationRef,
  type TokenUsageStats,
  type RunId,
  responseCalls,
  type SessionRow,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import {
  SessionLog,
  SessionViewAccess,
  unusableRows,
} from '@shared/session/runHistory';
import { deliveredResults } from '@shared/transcript/scriptCall';
import { type SessionView } from '@shared/session/sessionView';

import {
  failedStep,
  failedWith,
  HistoryPageSchema,
  HistoryQueryFailed,
  HistoryQueryRefused,
  spawnQueryStore,
  request,
  type HistoryCell,
  type HistoryPage,
  type Store,
} from './childSource';
import {
  cutJson,
  cutText,
  runWrites,
  type CallPositions,
  statementRejection,
  type HistoryWrite,
} from './views';

const CHANNEL = 'HistoryQuery';
const QUERY_DEADLINE = '5 seconds';
/** Rows one query returns; the page says when more exist. */
export const HISTORY_QUERY_ROW_CAP = 200;
/** Serialized page ceiling before a result leaves the query process. */
export const HISTORY_QUERY_PAGE_LIMIT_BYTES = 4 * 1024 * 1024;
/** Capped writes per append keep requests bounded for any history length. */
const APPEND_OPS = 500;

/** The session a store reads: its run history rows, current commit and view. */
interface HistorySession {
  readonly log: SessionLog['Service'];
  readonly view: SessionViewAccess['Service'];
}

type ModelMessage = Extract<SessionRow, { type: 'model.message' }>;

/** The write that lists request `invocation` of `runId`, running, unless it
 *  is listed. */
const modelAttempt = (
  runId: RunId,
  at: string,
  { invocationId, attempt }: InvocationRef,
  model: string,
): HistoryWrite => ({
  statement: 'modelAttempt',
  params: {
    run_id: runId,
    invocation_id: invocationId,
    attempt,
    model,
    started_at: at,
  },
});

/** The write that ends request `invocation` of `runId`. */
const modelEnd = (
  runId: RunId,
  at: string,
  { invocationId, attempt }: InvocationRef,
  status: Extract<HistoryWrite, { statement: 'modelEnd' }>['params']['status'],
  end: { output?: string; usage?: TokenUsageStats | null },
): HistoryWrite => ({
  statement: 'modelEnd',
  params: {
    status,
    output: end.output ?? null,
    input_tokens: end.usage?.inputTokens ?? null,
    output_tokens: end.usage?.outputTokens ?? null,
    cost: end.usage?.cost ?? null,
    ended_at: at,
    run_id: runId,
    invocation_id: invocationId,
    attempt,
  },
});

/** The writes one `model.message` row makes: a request sent or ended, and
 *  the tool calls a response or a hand-down issues. */
function modelWrites(
  calls: CallPositions,
  runId: RunId,
  { payload: p }: ModelMessage,
  at: string,
): HistoryWrite[] {
  const issue = ({ logId, callId, toolName }: DispatchFacts, input: string) =>
    toolCall(calls, logId, {
      run_id: runId,
      call_id: callId,
      script_call_id: null,
      tool: toolName,
      input: cutText(input),
      issued_at: at,
    });
  switch (p.kind) {
    case 'accepted':
      return [modelAttempt(runId, at, p.invocation, p.origin.requestedModel)];
    case 'retired':
      return [modelEnd(runId, at, p.invocation, 'cancelled', {})];
    case 'response': {
      const parts = p.turn.content;
      const text = parts
        .flatMap((part) => (part.kind === 'message' ? part.content : []))
        .map((part) => part.text)
        .join('');
      return [
        // A background request's accepted row opened it already.
        modelAttempt(
          runId,
          at,
          p.invocation,
          p.turn.requestedOrigin.requestedModel,
        ),
        modelEnd(runId, at, p.invocation, 'completed', {
          output: cutText(text),
          usage: p.usage,
        }),
        ...Arr.zipWith(
          responseCalls(p),
          parts.filter((part) => part.kind === 'local-call'),
          (call, part) => issue(call, part.argumentsText),
        ),
      ];
    }
    case 'handed-down':
      return [issue(p.call, p.argumentsText)];
    // The messages a run appends end no request and issue no call; a
    // delivery ends the calls whose result it alone holds.
    case 'append':
      return deliveredResults(p).flatMap(({ logId, result, skipped }) =>
        toolEnd(calls.byCard.get(logId), at, result, skipped),
      );
  }
}

/** The write that issues a call at the next position, under its card. */
function toolCall(
  calls: CallPositions,
  /** The card the call opens; null for a script's host function. */
  card: string | null,
  call: Omit<
    Extract<HistoryWrite, { statement: 'toolCall' }>['params'],
    'position'
  >,
): HistoryWrite {
  calls.last += 1;
  if (card !== null) calls.byCard.set(card, calls.last);
  calls.byCall.set(`${call.run_id}/${call.call_id}`, calls.last);
  return { statement: 'toolCall', params: { position: calls.last, ...call } };
}

/** The write that ends the call at `position` with `result`, or none for a
 *  call the store never issued. */
const toolEnd = (
  position: number | undefined,
  at: string,
  result: FinishedToolResult,
  skipped: boolean,
): HistoryWrite[] => {
  if (position === undefined) return [];
  const done = result.status === 'executed';
  return [
    {
      statement: 'toolEnd',
      params: {
        status: readsSkipped(skipped, result)
          ? 'skipped'
          : done
            ? 'executed'
            : 'failed',
        output: done ? cutText(result.output ?? null) : null,
        value: done ? cutJson(result.value) : null,
        error: done ? null : cutText(result.error),
        ended_at: at,
        position,
      },
    },
  ];
};

/** The writes one of `runId`'s history rows makes, from its decoded
 *  payload; `calls` places each issued call. */
function callWrites(
  calls: CallPositions,
  runId: RunId,
  row: SessionRow,
): HistoryWrite[] {
  const at = new Date(row.at).toISOString();
  if (row.type === 'model.message') return modelWrites(calls, runId, row, at);
  if (row.type === 'script.call') {
    const { callId, scriptCallId, toolName, input, logId } = row.payload;
    return [
      toolCall(calls, logId, {
        run_id: runId,
        call_id: callId,
        script_call_id: scriptCallId,
        tool: toolName,
        input: cutJson(input),
        issued_at: at,
      }),
    ];
  }
  const issued = (callId: string) => calls.byCall.get(`${runId}/${callId}`);
  if (row.type === 'tool.intent') {
    const position = issued(row.payload.callId);
    return position === undefined
      ? []
      : [{ statement: 'toolStart', params: { started_at: at, position } }];
  }
  if (row.type === 'tool.result') {
    const { skipped, result, callId } = row.payload;
    return toolEnd(issued(callId), at, result, skipped === true);
  }
  // A run's other history rows (positions, requests, offered tools, blobs,
  // a compaction's edit, a fork's seed) record no call fact.
  return [];
}

/** The session's history query (`executions` `query`): one read over the
 *  session's display rows and runs as of the call, in a store closed with
 *  the session. */
export class HistoryQuery extends Context.Service<
  HistoryQuery,
  {
    readonly query: (
      sql: string,
      params: readonly HistoryCell[],
    ) => Effect.Effect<
      HistoryPage,
      HistoryQueryRefused | HistoryQueryFailed | DatabaseReadFailed
    >;
  }
>()('@texra-ai/worldline/session/HistoryQuery') {}

/** The session's {@link HistoryQuery}, over its log and view. */
export class HistoryQueryStore implements Context.Service.Shape<
  typeof HistoryQuery
> {
  /** Built in the session's scope: the store's process closes with it. */
  static readonly make: Effect.Effect<
    HistoryQueryStore,
    never,
    Scope.Scope | ChildProcessSpawner | SessionLog | SessionViewAccess
  > = Effect.gen(function* () {
    return new HistoryQueryStore(
      { log: yield* SessionLog, view: yield* SessionViewAccess },
      yield* ScopedRef.make<Store | undefined>(() => undefined),
      yield* ChildProcessSpawner,
    );
  });

  private readonly lane = Semaphore.makeUnsafe(1);

  private readonly session: HistorySession;
  private readonly store: ScopedRef.ScopedRef<Store | undefined>;
  private readonly spawner: ChildProcessSpawner['Service'];
  private constructor(
    session: HistorySession,
    store: ScopedRef.ScopedRef<Store | undefined>,
    spawner: ChildProcessSpawner['Service'],
  ) {
    this.session = session;
    this.store = store;
    this.spawner = spawner;
  }

  /** Run one read over the session's history as of this call. */
  query(
    sql: string,
    params: readonly HistoryCell[],
  ): Effect.Effect<
    HistoryPage,
    HistoryQueryRefused | HistoryQueryFailed | DatabaseReadFailed
  > {
    const rejection = statementRejection(sql);
    if (rejection !== null) {
      return Effect.fail(
        new HistoryQueryRefused({ reason: 'not-a-read', message: rejection }),
      );
    }
    return this.lane.withPermit(
      this.run(sql, params).pipe(
        Effect.onInterrupt(() => this.discard('its caller was interrupted')),
        // A failed feed may have appended part of its rows: the next query
        // rebuilds the store rather than append them twice.
        Effect.tapError((error) =>
          error._tag === 'HistoryQueryRefused'
            ? Effect.void
            : this.discard(error.message),
        ),
      ),
    );
  }

  private readonly run = Effect.fn('HistoryQueryStore.run')(
    { self: this },
    function* (sql: string, params: readonly HistoryCell[]) {
      const { log, view } = this.session;
      const now = log.now();
      // One watermark for every table: the first view that applied every
      // row committed by this call, and call facts through its cursor.
      const { cursor: target, runs } = yield* view.changes.pipe(
        Stream.filter(({ cursor }) => cursor >= now),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
        failedWith('The session view stopped before this query could read it.'),
      );
      // A cleared database restarts its commits below what the store holds.
      let store = yield* ScopedRef.get(this.store);
      if (store === undefined || target < store.cursor) {
        if (store !== undefined)
          yield* this.discard('the session database was cleared');
        yield* ScopedRef.set(
          this.store,
          Effect.interruptible(spawnQueryStore(this.spawner)),
        );
        store = yield* ScopedRef.get(this.store);
        if (store === undefined)
          return yield* Effect.die(
            new Error('The history query store did not retain its process.'),
          );
      }
      // View snapshots are immutable: the same `runs` at the same cursor is
      // already in the store.
      if (target > store.cursor || runs !== store.runs) {
        yield* this.feed(store, runs, target);
        store.cursor = target;
        store.runs = runs;
      }
      const reply = yield* request(store, {
        kind: 'query',
        sql,
        params,
        cap: HISTORY_QUERY_ROW_CAP,
        maxBytes: HISTORY_QUERY_PAGE_LIMIT_BYTES,
      }).pipe(
        Effect.timeoutOrElse({
          duration: QUERY_DEADLINE,
          orElse: () =>
            this.discard('a query ran past its deadline').pipe(
              Effect.andThen(
                new HistoryQueryRefused({
                  reason: 'timeout',
                  message: `The query did not finish within ${QUERY_DEADLINE} and was stopped. Narrow it (filter by run_id, add LIMIT) and retry.`,
                }),
              ),
            ),
        }),
      );
      if (reply instanceof HistoryQueryRefused) return yield* reply;
      return yield* Schema.decodeUnknownEffect(HistoryPageSchema)(
        reply.value,
      ).pipe(failedWith('The history query process sent an unreadable page.'));
    },
  );

  /** Send call facts through `target`, then changes to the runs they name.
   *  Batch across runs: one request and transaction per batch. */
  private feed(store: Store, runs: SessionView['runs'], target: CommitOrdinal) {
    const { log } = this.session;
    const previousPosition = store.calls.last;
    return Stream.fromIterable(runs.values()).pipe(
      Stream.mapEffect((run) =>
        Effect.gen(function* () {
          const after = store.fed.get(run.id);
          // A run whose history cannot decode stays listed with the reason.
          if (typeof after === 'string') return [];
          // A view change alone adds no rows. An ended run takes no new
          // rows until its next activation, which replaces its view.
          if (
            after !== undefined &&
            (target === store.cursor ||
              (run.outcome !== null && store.runs?.get(run.id) === run))
          )
            return [];
          const rows = yield* log.history(run.id, (after ?? 0) + 1).pipe(
            Effect.catchIf(
              (error) => unusableRows(error),
              (error) =>
                Effect.logWarning(
                  `History query leaves out the calls of run ${run.id}: ${error.message}`,
                ).pipe(withLogChannel(CHANNEL), Effect.as(error.message)),
            ),
          );
          if (typeof rows === 'string') {
            store.fed.set(run.id, rows);
            return [];
          }
          let seq = after ?? 0;
          const writes: HistoryWrite[] = [];
          for (const row of rows) {
            if (row.commit > target) break;
            seq = row.seq;
            for (const op of callWrites(store.calls, run.id, row))
              writes.push(op);
          }
          store.fed.set(run.id, seq);
          return writes;
        }),
      ),
      Stream.flattenIterable,
      Stream.concat(
        Stream.fromIterable(runWrites(runs, store, previousPosition)),
      ),
      Stream.rechunk(APPEND_OPS),
      Stream.runForEachArray((ops) =>
        request(store, { kind: 'append', ops }).pipe(
          Effect.flatMap(failedStep('rows')),
        ),
      ),
    );
  }

  private discard(why: string): Effect.Effect<void> {
    return Effect.flatMap(ScopedRef.get(this.store), (store) => {
      if (store === undefined) return Effect.void;
      return Effect.logWarning(
        `History query store closed: ${why}; the next query rebuilds it.`,
      ).pipe(
        withLogChannel(CHANNEL),
        Effect.andThen(ScopedRef.set(this.store, Effect.undefined)),
      );
    });
  }
}
