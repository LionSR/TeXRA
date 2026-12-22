/**
 * A session's history query store: the model's SQL runs against a separate
 * in-memory database that holds the session's runs, as the view has them,
 * and their call facts (each model request, each tool call and each message
 * sent to a run), all as of the first view that applied the commit the query
 * was asked at. The tables are `views.ts`'s, each cell filled from a decoded
 * value, so nothing a statement names reaches the session database or a
 * stored row's encoding.
 *
 * The store is a child process (`childSource.ts`), started on the first
 * query and closed with the session's scope. Each query first feeds it the
 * call rows committed since the last one. Queries run one at a time; a
 * query past its deadline, or one whose caller is interrupted, kills the
 * process, and the next query rebuilds the store from the start.
 */
import {
  HashMap,
  Array as Arr,
  Context,
  Effect,
  Schema,
  type Scope,
  RcRef,
  Duration,
  Semaphore,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { withLogChannel } from '@logger/effectLog';
import {
  readsSkipped,
  type DispatchFacts,
  type InvocationRef,
  type TokenUsageStats,
  type RunId,
  responseCalls,
  type SessionRow,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { followUpDisplay } from '@shared/subagentFollowup';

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
      return [modelEnd(runId, at, p.invocation, 'retired', {})];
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
    // The messages a run appends end no request and issue no call.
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
  if (card !== null) {
    let cards = calls.byRun.get(call.run_id);
    if (!cards) {
      cards = new Map();
      calls.byRun.set(call.run_id, cards);
    }
    cards.set(card, calls.last);
  }
  return { statement: 'toolCall', params: { position: calls.last, ...call } };
}

type QueuedMessage = Extract<SessionRow, { type: 'followup.queued' }>;

/** The write that lists a message queued on `runId`, unread. */
const queuedMessage = (
  runId: RunId,
  { followUpId, content }: QueuedMessage,
  at: string,
): HistoryWrite => {
  const { from } = content;
  const kind = {
    user: 'user',
    run: 'delivery' in content ? 'report' : 'message',
    self: 'note',
  } as const;
  return {
    statement: 'message',
    params: {
      message_id: followUpId,
      sender_id: from.kind === 'run' ? from.runId : null,
      recipient_id: runId,
      kind: kind[from.kind],
      text: cutText(followUpDisplay(content)),
      sent_at: at,
    },
  };
};

/** The writes one row makes, from its decoded
 *  payload; `calls` places each issued call. */
function callWrites(calls: CallPositions, row: SessionRow): HistoryWrite[] {
  const runId = row.aggregateId;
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
          started_at: at,
          run_id: runId,
          call_id: row.payload.callId,
        },
      },
    ];
  }
  if (row.type === 'tool.result') {
    const { skipped, result, callId } = row.payload;
    const done = result.status === 'executed';
    return [
      {
        statement: 'toolEnd',
        params: {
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
  if (row.type === 'followup.queued') return [queuedMessage(runId, row, at)];
  if (row.type === 'followup.consumed') {
    const dropped = row.disposition === 'dropped';
    return [
      {
        statement: 'messageTaken',
        params: {
          status: dropped ? 'dropped' : 'read',
          read_at: dropped ? null : at,
          recipient_id: runId,
          message_id: row.followUpId,
        },
      },
    ];
  }
  throw new Error(`Unexpected call row ${row.type}`);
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
>()('@texra-ai/worldline/session/HistoryQuery') {
  /** The query process starts with the first read and closes with the session. */
  static readonly make: Effect.Effect<
    HistoryQuery['Service'],
    never,
    Scope.Scope | ChildProcessSpawner | SessionLog | SessionViewAccess
  > = Effect.gen(function* () {
    const log = yield* SessionLog;
    const views = yield* SessionViewAccess;
    const spawner = yield* ChildProcessSpawner;
    const active = yield* RcRef.make({
      acquire: spawnQueryStore(spawner),
      idleTimeToLive: Duration.infinity,
    });
    const lane = yield* Semaphore.make(1);

    const discard = (why: string) =>
      Effect.logWarning(
        `History query store discarded because ${why}. The next query rebuilds it.`,
      ).pipe(withLogChannel(CHANNEL), Effect.andThen(RcRef.invalidate(active)));

    const run = Effect.fn('HistoryQuery.run')(function* (
      sql: string,
      params: readonly HistoryCell[],
    ) {
      // Every table describes the same commit, including calls issued by
      // a run whose title and status have not changed.
      const { listing, cursor } = yield* views.reader.applied(log.now());
      const { runs, local } = listing;
      // A cleared database restarts its commits below what the store holds.
      const current = yield* RcRef.get(active);
      const store =
        current.view && cursor < current.view.cursor
          ? yield* discard('the session database was cleared').pipe(
              Effect.andThen(RcRef.get(active)),
            )
          : current;
      // Run status can change without a commit when a holder comes or
      // goes. Streaming text and transcript selections have no SQL column.
      const previous = store.view;
      if (!previous || cursor !== previous.cursor || local !== previous.local) {
        const next = { runs, local, cursor };
        const from = previous?.cursor ?? 0;
        const changes = runWrites(
          next,
          store,
          previous && log.recentRows(from, cursor),
        );
        const calls = from === cursor ? Stream.empty : log.calls(from, cursor);
        yield* calls.pipe(
          Stream.filter((row) => HashMap.has(runs, row.aggregateId)),
          Stream.map((row) => callWrites(store.calls, row)),
          Stream.flattenIterable,
          Stream.prepend(changes.removals),
          Stream.concat(Stream.fromIterable(changes.updates())),
          Stream.rechunk(APPEND_OPS),
          Stream.runForEachArray((ops) =>
            request(store, { kind: 'append', ops }).pipe(
              Effect.flatMap(failedStep('rows')),
            ),
          ),
        );
        store.view = next;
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
            discard('a query ran past its deadline').pipe(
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
    });

    return {
      query(sql, params) {
        const rejection = statementRejection(sql);
        if (rejection !== null) {
          return Effect.fail(
            new HistoryQueryRefused({
              reason: 'not-a-read',
              message: rejection,
            }),
          );
        }
        return lane.withPermit(
          run(sql, params).pipe(
            Effect.onInterrupt(() => discard('its caller was interrupted')),
            // A failed feed may have appended part of its rows: the next query
            // rebuilds the store rather than append them twice.
            Effect.tapError((error) =>
              error._tag === 'HistoryQueryRefused'
                ? Effect.void
                : discard(error.message),
            ),
            Effect.scoped,
          ),
        );
      },
    };
  });
}
