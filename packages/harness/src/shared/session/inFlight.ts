/**
 * What a run has in flight between asking and delivering. First the model
 * invocation: the accepted background operation a resume observes, the one
 * part of a request its rows hold (an attempt and its failure are the
 * invoker's, in memory, as Codex and opencode keep them). Then the response
 * it stands on until
 * its calls finish: a model's `response`, or the `handed-down` call a
 * script's run opens on, which no model made, so its assistant message has
 * a null origin.
 */
import type {
  CommitOrdinal,
  DispatchFacts,
  InvocationRef,
  ToolResultPayload,
} from '@shared/schemas';
import { HashMap, Option, Result } from 'effect';

import type { ModelOrigin, RemoteOperation } from '@texra-ai/llm';
import type { HistoryMessage } from './historyTurns';
import type { RowOf } from './runRowsShape';
import type { RowRejection, RunState } from './runState';

/** A row out of the order the run history writes. */
export const outOfOrder = (
  detail: string,
): Result.Result<never, RowRejection> =>
  Result.fail({ reason: 'out-of-order', detail });

/** What a request sent, by address: its recorded context, the binding's
 *  origin (`recordedRequest.ts`), and whether it went without the
 *  continuation recorded for that origin. */
export type SentRequest = {
  readonly request: string;
  readonly origin: ModelOrigin;
  readonly unchained?: true;
};

/** An accepted background operation, as its `accepted` row left it: a
 *  resume observes it under the request it was submitted as, never
 *  resubmits it, until its response or a `retired` row. */
export type AcceptedOperation = {
  readonly ref: InvocationRef;
  readonly sent: SentRequest;
  readonly operation: RemoteOperation;
  readonly deadlineAtMs: number;
};

/** A call's result, as its `tool.result` row records it. */
export type ToolCallResult = Pick<
  ToolResultPayload,
  'skipped' | 'result' | 'attachments'
>;

/** How far one call got, as its rows say: `issued`, no body started;
 *  `started`, its `tool.intent` committed, so the body may have run;
 *  `finished`, its `tool.result` committed at `at`. */
export type CallStatus =
  | { readonly kind: 'issued' }
  | { readonly kind: 'started' }
  | ({
      readonly kind: 'finished';
      readonly at: CommitOrdinal;
    } & ToolCallResult);

/** One call of the pending response, the same record whichever issued it:
 *  the response (`script` null) or one of its `script` calls' guests, whose
 *  `script.call` row it carries. */
export type PendingCall = {
  readonly script: RowOf<'script.call'> | null;
  readonly status: CallStatus;
};

/** A response whose calls are not yet all finished and delivered. */
export type PendingResponse = {
  readonly responseId: string;
  /** The message it enters history as once its calls are finished. */
  readonly assistant: Extract<HistoryMessage, { readonly role: 'assistant' }>;
  /** The response's own calls, in order. Only their results enter history:
   *  the delivering append carries one per call. */
  readonly calls: readonly DispatchFacts[];
  /** Every call by id, the response's and its scripts' alike. */
  readonly records: HashMap.HashMap<string, PendingCall>;
};

/** A provider may supply any string as a call id. */
export const pendingCallOf = (
  pending: PendingResponse | null,
  callId: string,
): PendingCall | undefined =>
  pending === null
    ? undefined
    : Option.getOrUndefined(HashMap.get(pending.records, callId));

/** The result of `callId` the rows committed, or null. */
export const callResultOf = (
  pending: PendingResponse,
  callId: string,
): Extract<CallStatus, { kind: 'finished' }> | null => {
  const status = pendingCallOf(pending, callId)?.status;
  return status?.kind === 'finished' ? status : null;
};

/** A call's committed result asks to end the turn (`submit_output`'s). */
export const endsTurn = (
  recorded: Pick<ToolCallResult, 'result'> | null,
): boolean =>
  recorded?.result.status === 'executed' && recorded.result.endTurn === true;

/** The delivery of `pending`'s results, at `state`, ends the turn: a
 *  script run's handed-down call has no model to answer it, and one of a
 *  response's own calls (never a script's) may end it by its result. */
export const deliveryEndsTurn = (
  state: Pick<RunState, 'handedDown'>,
  pending: PendingResponse,
): boolean =>
  state.handedDown !== null ||
  pending.calls.some(({ callId }) => endsTurn(callResultOf(pending, callId)));
