/**
 * A resume observes an accepted background operation or finishes the
 * pending calls of a response. A script starts with a `handed-down` call
 * that no model made, so its assistant message has a null origin.
 */
import type {
  HistoryMessage,
  IssuedCall,
  ModelMessagePayload,
  ToolResultPayload,
} from '@shared/schemas';
import { HashMap, Option, Result } from 'effect';

import type { RowOf } from './runRowsShape';
import type { RowRejection, RunState } from './runState';

/** A row out of the order the run history writes. */
export const outOfOrder = (
  detail: string,
): Result.Result<never, RowRejection> => Result.fail({ detail });

/** A resume observes the accepted operation until its response or a
 *  `retired` row. */
export type AcceptedOperation = Extract<
  ModelMessagePayload,
  { kind: 'accepted' }
>;

/** A call's result, as its `tool.result` row records it. */
export type ToolCallResult = Pick<
  ToolResultPayload,
  'skipped' | 'result' | 'attachments'
>;

/** How far one call got, as its rows say: `issued`, no body started;
 *  `started`, its `tool.intent` committed, so the body may have run;
 *  `finished`, its `tool.result` committed. */
export type CallStatus =
  | { readonly kind: 'issued' }
  | { readonly kind: 'started' }
  | ({ readonly kind: 'finished' } & ToolCallResult);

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
  readonly calls: readonly IssuedCall[];
  /** Every call by id, the response's and its scripts' alike. */
  readonly records: HashMap.HashMap<string, PendingCall>;
};

/** Whether a request of the turn is in flight: a background operation the
 *  provider accepted, or a response whose calls are not all delivered.
 *  The step belongs to the request that made it until both are done, and
 *  no other call opens meanwhile. */
export const requestInFlight = (
  state: Pick<RunState, 'accepted' | 'pendingResponse'>,
): boolean => state.accepted !== null || state.pendingResponse !== null;

/** The pending response if it is `responseId`'s, else null. */
export const pendingOf = (
  state: Pick<RunState, 'pendingResponse'>,
  responseId: string,
): PendingResponse | null =>
  state.pendingResponse?.responseId === responseId
    ? state.pendingResponse
    : null;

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
  pending: PendingResponse | null,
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
