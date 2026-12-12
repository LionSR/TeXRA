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
  modelFailureMessage,
  readsSkipped,
  type CommitOrdinal,
  type DispatchFacts,
  type InvocationRef,
  type TokenUsageStats,
  type RunId,
  type SessionRow,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import {
  SessionLog,
  SessionViewAccess,
  unusableRowsReason,
} from '@shared/session/runHistory';
import { type SessionView } from '@shared/session/sessionView';

import {
  type CallPositions,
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
  replaceRuns,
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

/** The write that ends request `invocation` of `runId`. */
const modelEnd = (
  runId: RunId,
  at: string,
  { invocationId, attempt }: InvocationRef,
  status: Extract<HistoryWrite, { statement: 'modelEnd' }>['params']['status'],
  end: { output?: string; error?: string; usage?: TokenUsageStats | null },
): HistoryWrite => ({
  statement: 'modelEnd',
  params: {
    status,
    output: end.output ?? null,
    error: end.error ?? null,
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
    case 'attempt': {
      const { invocationId, attempt } = p.invocation;
      const model = p.origin.requestedModel;
      return [
        {
          statement: 'modelAttempt',
          params: {
            run_id: runId,
            invocation_id: invocationId,
            attempt,
            model,
            started_at: at,
          },
        },
      ];
    }
    case 'failed': {
      return [
        modelEnd(runId, at, p.invocation, 'failed', {
          error: modelFailureMessage(p.error),
        }),
      ];
    }
    case 'cancelled':
      return [modelEnd(runId, at, p.invocation, 'cancelled', {})];
    case 'response': {
      const parts = p.turn.content;
      const text = parts
        .flatMap((part) => (part.kind === 'message' ? part.content : []))
        .map((part) => part.text)
        .join('');
      const args = parts.flatMap((part) =>
        part.kind === 'local-call' ? [part.argumentsText] : [],
      );
      return [
        modelEnd(runId, at, p.invocation, 'completed', {
          output: cutText(text),
          usage: p.usage,
        }),
        // The payload's schema binds each dispatch fact to its local call,
        // one to one and in order, so the pairs are exact.
        ...Arr.zip(p.calls, args).map(([call, input]) => issue(call, input)),
      ];
    }
    case 'handed-down':
      return [issue(p.call, p.argumentsText)];
    // An accepted remote operation and the messages a run appends end no
    // request and issue no call.
    case 'accepted':
    case 'append':
      return [];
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
  return { statement: 'toolCall', params: { position: calls.last, ...call } };
}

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
  if (row.type === 'tool.intent') {
    return [
      {
        statement: 'toolStart',
        params: {
          attempt: row.payload.attempt,
          started_at: at,
          run_id: runId,
          call_id: row.payload.callId,
        },
      },
    ];
  }
  if (row.type === 'tool.result') {
    const { attempt, skipped, result, callId } = row.payload;
    const done = result.status === 'executed';
    return [
      {
        statement: 'toolEnd',
        params: {
          attempt,
          status: readsSkipped(skipped === true, result)
            ? 'skipped'
            : done
              ? 'executed'
              : 'failed',
          output: done ? cutText(result.output ?? null) : null,
          value: done ? cutJson(result.value) : null,
          error: done ? null : cutText(result.error),
          ended_at: at,
          run_id: runId,
          call_id: callId,
        },
      },
    ];
  }
  // A run's other history rows (positions, requests, offered tools, blobs,
  // hook outcomes, a compaction's edit, a fork's seed) record no call fact.
  return [];
}

/** Send `ops` to the store, a bounded request at a time. */
const append = (store: Store, ops: readonly HistoryWrite[]) =>
  Effect.forEach(
    Arr.chunksOf(ops, APPEND_OPS),
    (chunk) =>
      request(store, { kind: 'append', ops: chunk }).pipe(
        Effect.flatMap(failedStep('rows')),
      ),
    { discard: true },
  );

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
        yield* append(store, replaceRuns(runs, store));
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

  /** Feed `store` the call facts each of `runs` committed through `target`
   *  since the last feed, and drop the runs the view no longer holds. */
  private feed(store: Store, runs: SessionView['runs'], target: CommitOrdinal) {
    return Effect.gen({ self: this }, function* () {
      for (const id of store.fed.keys()) {
        if (runs.has(id)) continue;
        store.fed.delete(id);
        yield* append(store, [
          { statement: 'removeTools', params: { run_id: id } },
          { statement: 'removeModels', params: { run_id: id } },
        ]);
      }
      for (const run of runs.values()) {
        const fed = store.fed.get(run.id);
        // A run whose rows do not decode in this build never will: its row
        // in runs says why its calls are missing, and it is not read again.
        if (fed !== undefined && 'unreadable' in fed) continue;
        // An ended run takes no row before its next activation, which
        // replaces its view.
        if (fed?.view === run && run.outcome !== null) continue;
        const after = fed?.seq ?? 0;
        const rows = yield* this.session.log.history(run.id, after + 1).pipe(
          Effect.catchIf(
            (error) => unusableRowsReason(error) !== undefined,
            (error) =>
              Effect.logWarning(
                `History query leaves out the calls of run ${run.id}: ${error.message}`,
              ).pipe(withLogChannel(CHANNEL), Effect.as(error.message)),
          ),
        );
        if (typeof rows === 'string') {
          store.fed.set(run.id, { unreadable: rows });
          continue;
        }
        const kept = rows.filter((row) => row.commit <= target);
        yield* append(
          store,
          kept.flatMap((row) => callWrites(store.calls, run.id, row)),
        );
        store.fed.set(run.id, { view: run, seq: kept.at(-1)?.seq ?? after });
      }
    });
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
