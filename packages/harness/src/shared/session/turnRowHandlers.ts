/**
 * The row handlers for a turn in flight: the entries of `ROW_HANDLERS`
 * (`runState.ts`) that update the turn's accepted background operation and
 * its pending response, whose records `inFlight.ts` defines.
 *
 * Lifecycle: no row records a request or its failure; a background
 * submission's `accepted` row holds its operation until its `response` or a
 * `retired` row. A response with calls (or a script run's `handed-down` call)
 * opens the pending response, each call of which a `script.call` issues, a
 * `tool.intent` starts and a `tool.result` finishes; the `append` that
 * delivers the results, once every call has one (a model's `script` call's
 * being the delivery itself), closes the turn. The
 * `response` and that `append` each move where the loop stands
 * (`RunState.at`), which no `run.position` restates. Single writer:
 * `RunCell.append` commits every row these handlers read, and
 * `applyRunRows` alone applies them.
 */
import { Result } from 'effect';

import { assistantMessageFromResult } from '@texra-ai/llm';
import {
  type DispatchFacts,
  responseCalls,
  type ScriptCallPayload,
} from '@shared/schemas';
import { formatResultCount } from '@utils/text/stringUtils';
import { byId, copyById, ownCopy, type BatchCopies } from './runRows';
import { callKey, resultFacts, turnText, withInput } from './runFacts';
import {
  callResultOf,
  deliveryEndsTurn,
  outOfOrder,
  type PendingCall,
  type PendingResponse,
} from './inFlight';
import type { HistoryMessage, ModelMessagePayload } from './historyTurns';
import type {
  RowHandler,
  RowOutcome,
  RowRejection,
  RunState,
} from './runState';

/** The pending response row `p` opens, with every call issued. */
function pendingResponseOf(
  p: Extract<ModelMessagePayload, { kind: 'response' | 'handed-down' }>,
): PendingResponse {
  const calls = p.kind === 'response' ? responseCalls(p) : [p.call];
  const opened = {
    responseId: p.responseId,
    calls,
    records: byId(
      calls.map((call): [string, PendingCall] => [
        call.callId,
        { script: null, status: { kind: 'issued' } },
      ]),
    ),
  };
  if (p.kind === 'response')
    return { ...opened, assistant: assistantMessageFromResult(p.turn) };
  const { call, argumentsText } = p;
  return {
    ...opened,
    assistant: {
      role: 'assistant',
      origin: null,
      content: [
        {
          kind: 'local-call',
          providerCallId: call.callId,
          name: call.toolName,
          argumentsText,
        },
      ],
    },
  };
}

/** `messages` with `added` appended: the batch's own array, changed in place
 *  once copied, so a batch of rows appends without re-copying the history. */
const appended = (
  copies: BatchCopies,
  state: RunState,
  ...added: readonly HistoryMessage[]
): HistoryMessage[] => {
  const messages = ownCopy(copies, state.messages, (m) => [...m]);
  for (const message of added) messages.push(message);
  return messages;
};

/** `state` with `call` as `pending`'s record of `callId`. */
const withCall = (
  copies: BatchCopies,
  state: RunState,
  pending: PendingResponse,
  callId: string,
  call: PendingCall,
): RunState => {
  const records = ownCopy(copies, pending.records, copyById);
  records[callId] = call;
  return { ...state, pendingResponse: { ...pending, records } };
};

/** `state` with the calls `at.responseId` issued (`RunFacts.calls`). */
const withIssued = (
  copies: BatchCopies,
  state: RunState,
  issued: readonly Pick<
    DispatchFacts | ScriptCallPayload,
    'callId' | 'toolName' | 'logId'
  >[],
  at: Omit<RunState['calls'][string], 'toolName' | 'logId'>,
): RunState => {
  const calls = ownCopy(copies, state.calls, copyById);
  for (const { callId, toolName, logId } of issued)
    calls[callKey(at.responseId, callId)] = { ...at, toolName, logId };
  return { ...state, calls };
};

/** Why the delivery's tool group does not answer every call of `pending`
 *  in call order, with the status its committed result holds or, for a call
 *  it closes (`closes`, under the call's card), as its only result; or
 *  null. */
const unreportedCall = (
  pending: PendingResponse,
  { messages: [group], closes = [] }: Message<'append'>,
): string | null => {
  const results = group?.role === 'tool' ? group.results : [];
  if (results.length !== pending.calls.length)
    return `${formatResultCount(results.length, 'result')} for ${formatResultCount(pending.calls.length, 'call')}`;
  for (const [ordinal, { callId, logId }] of pending.calls.entries()) {
    const recorded = callResultOf(pending, callId)?.result.status;
    const reported = results[ordinal];
    if (reported?.callOrdinal !== ordinal)
      return `ordinal ${ordinal} does not report ${callId}'s result`;
    // A call this delivery closes has no result of its own: this is it.
    const closed = closes.find((c) => c.callOrdinal === ordinal);
    if (closed !== undefined) {
      if (closed.logId !== logId || recorded !== undefined)
        return `ordinal ${ordinal} closes ${callId}, which ${recorded === undefined ? 'has another card' : 'has a result'}`;
      continue;
    }
    const expected = recorded === 'executed' ? 'success' : 'error';
    if (recorded === undefined || reported.status !== expected)
      return `ordinal ${ordinal} does not report ${callId}'s result`;
  }
  return null;
};

/** The calls a delivery closes that started: each ran, though no result
 *  row counts it (`RunFacts.toolCalls`). */
const closedRuns = (
  pending: PendingResponse,
  { closes = [] }: Message<'append'>,
): number =>
  closes.filter(({ callOrdinal }) => {
    const call = pending.calls[callOrdinal];
    return (
      call !== undefined &&
      pending.records[call.callId]?.status.kind === 'started'
    );
  }).length;

type MessageKind = ModelMessagePayload['kind'];
type Message<K extends MessageKind> = Extract<ModelMessagePayload, { kind: K }>;
/**
 * The `model.message` handlers, by payload kind: the turn's accepted
 * background operation (`accepted`, `retired`), its `response`, a script
 * run's `handed-down` call, and an `append` that is a new turn's input or
 * the delivery of the pending response, which every call of it must have a
 * result for first.
 */
const MESSAGE_HANDLERS: {
  readonly [K in MessageKind]: (
    state: RunState,
    p: Message<K>,
    copies: BatchCopies,
  ) => RowOutcome;
} = {
  accepted: (state, p) =>
    Result.succeed({
      ...state,
      accepted: {
        ref: p.invocation,
        sent: {
          request: p.request,
          origin: p.origin,
          ...(p.unchained && { unchained: p.unchained }),
        },
        operation: p.operation,
        deadlineAtMs: p.deadlineAtMs,
      },
    }),
  // A retirement of an operation the state does not hold (its `accepted`
  // row skipped as an earlier build's) retires nothing.
  retired: (state, p) =>
    Result.succeed(
      state.accepted?.ref.invocationId === p.invocation.invocationId
        ? { ...state, accepted: null }
        : state,
    ),
  response: (state, p, copies) => {
    if (state.pendingResponse !== null)
      return outOfOrder(
        `response ${p.responseId} while ${state.pendingResponse.responseId} is undelivered`,
      );
    const answered: RunState = {
      ...state,
      accepted: null,
      at: 'response.ready',
      continuation: p.turn.continuation ?? null,
      lastTurn: p.turn,
      answer: turnText(p.turn) || state.answer,
      countStale: false,
      finalTool: state.finalTool?.owed
        ? { ...state.finalTool, owed: false }
        : state.finalTool,
    };
    return Result.succeed(
      p.calls.length === 0
        ? {
            ...answered,
            messages: appended(
              copies,
              answered,
              assistantMessageFromResult(p.turn),
            ),
          }
        : { ...answered, pendingResponse: pendingResponseOf(p) },
    );
  },
  'handed-down': (state, p) =>
    state.accepted !== null || state.pendingResponse !== null
      ? outOfOrder(`handed-down ${p.responseId} over an open call`)
      : Result.succeed({
          ...state,
          pendingResponse: pendingResponseOf(p),
        }),
  append: (state, p, copies) => {
    // Input: a new turn, which clears the last one's accepted operation, and
    // records what the input changed.
    if (p.sourceResponse === null)
      return Result.succeed({
        ...state,
        messages: appended(copies, state, ...p.messages),
        accepted: null,
        overflowCompacted: false,
        input: withInput(state.input, p.input),
        ...(p.reason === 'final-tool' && {
          finalTool: { turn: state.turn, owed: true },
        }),
      });
    const pending = state.pendingResponse;
    const mismatch = (detail: string) =>
      Result.fail<RowRejection>({ reason: 'mismatched-delivery', detail });
    if (pending === null || pending.responseId !== p.sourceResponse)
      return mismatch(
        `append delivers ${p.sourceResponse}, pending is ${pending?.responseId ?? 'none'}`,
      );
    const unreported = unreportedCall(pending, p);
    if (unreported !== null) return mismatch(unreported);
    return Result.succeed({
      ...state,
      at: deliveryEndsTurn(state, pending) ? 'results.final' : 'results.ready',
      messages: appended(copies, state, pending.assistant, ...p.messages),
      pendingResponse: null,
      toolCalls: state.toolCalls + closedRuns(pending, p),
    });
  },
};

/** `p` applied by its kind's entry of {@link MESSAGE_HANDLERS}. */
const applyMessage = <K extends MessageKind>(
  kind: K,
  state: RunState,
  p: Message<K>,
  copies: BatchCopies,
): RowOutcome => MESSAGE_HANDLERS[kind](state, p, copies);

/** The handlers for the turn's rows: each needs an opened run, except a
 *  new turn's input. */
export const TURN_ROW_HANDLERS: {
  readonly [
    K in 'model.message' | 'script.call' | 'tool.intent' | 'tool.result'
  ]: RowHandler<K>;
} = {
  'model.message': {
    // A new turn's input opens nothing.
    requires: ({ payload: p }) =>
      p.kind === 'append' && p.sourceResponse === null ? 'any' : 'opened',
    apply: (state, { payload: p, commit, seq }, copies) => {
      const next = applyMessage(p.kind, state, p, copies);
      if (p.kind !== 'response') return next;
      const at = { responseId: p.responseId, commit, seq };
      return Result.map(next, (s) =>
        withIssued(copies, s, responseCalls(p), at),
      );
    },
  },
  'script.call': {
    requires: 'opened',
    apply: (state, row, copies) => {
      const p = row.payload;
      const pending = state.pendingResponse;
      if (!pending?.calls.some((call) => call.callId === p.scriptCallId))
        return outOfOrder(
          `${p.callId} names no pending call ${p.scriptCallId}`,
        );
      if (Object.hasOwn(pending.records, p.callId))
        return outOfOrder(`${p.callId} is already recorded`);
      const called = withCall(copies, state, pending, p.callId, {
        script: p,
        status: { kind: 'issued' },
      });
      // Issued where its script was (a handed-down one, by no response).
      const script = state.calls[callKey(pending.responseId, p.scriptCallId)];
      return Result.succeed(
        script === undefined ? called : withIssued(copies, called, [p], script),
      );
    },
  },
  'tool.intent': {
    // The call's body begins: from here it may have run. Once: a resume
    // never starts a started call again.
    requires: 'opened',
    apply: (state, row, copies) => {
      const p = row.payload;
      const pending = state.pendingResponse;
      const call = pending?.records[p.callId];
      const issuer = p.origin.kind === 'script' ? p.origin.scriptCallId : null;
      if (
        pending === null ||
        call === undefined ||
        (p.origin.kind === 'response' &&
          pending.responseId !== p.origin.responseId) ||
        (call.script?.scriptCallId ?? null) !== issuer
      )
        return outOfOrder(`intent names ${p.callId}, no call of its origin`);
      if (call.status.kind !== 'issued')
        return outOfOrder(`${p.callId} already ${call.status.kind}`);
      return Result.succeed(
        withCall(copies, state, pending, p.callId, {
          ...call,
          status: { kind: 'started' },
        }),
      );
    },
  },
  'tool.result': {
    requires: 'opened',
    apply: (state, row, copies) => {
      const p = row.payload;
      const pending = state.pendingResponse;
      const call =
        pending?.responseId === p.responseId
          ? pending.records[p.callId]
          : undefined;
      if (pending === null || call === undefined)
        return Result.fail({
          reason: 'orphan-settlement',
          detail: `${p.callId} is no pending call of ${p.responseId}`,
        });
      // A call has one result.
      if (call.status.kind === 'finished')
        return Result.fail({
          reason: 'orphan-settlement',
          detail: `${p.callId} already has a result`,
        });
      return Result.succeed({
        ...withCall(copies, state, pending, p.callId, {
          ...call,
          status: {
            kind: 'finished',
            at: row.commit,
            ...(p.skipped === true && { skipped: true }),
            result: p.result,
            attachments: p.attachments,
          },
        }),
        ...resultFacts(state, p, pending),
      });
    },
  },
};
