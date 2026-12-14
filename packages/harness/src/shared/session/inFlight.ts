/**
 * What a run has in flight between asking and delivering. First the model
 * invocation: the accepted background operation a resume observes, the one
 * part of a request its rows hold, and the step after a failed attempt,
 * which the invoker decides in memory, as Codex and opencode do: no row
 * records an attempt or its failure. Then the response it stands on until
 * its calls finish: a model's `response`, or the `handed-down` call a
 * script's run opens on, which no model made, so its assistant message has
 * a null origin.
 */
import type {
  CommitOrdinal,
  DispatchFacts,
  InvocationRef,
  ModelFailure,
  ScriptCallPayload,
  ToolResultPayload,
} from '@shared/schemas';
import { Array as Arr, Result } from 'effect';

import type { ModelOrigin, RemoteOperation } from '@texra-ai/llm';
import type { RunRowState } from './runRowsShape';
import type { HistoryMessage } from './historyTurns';
import type { RowRejection, RunState } from './runState';

/** A row out of the order the run history writes. */
export const outOfOrder = (
  detail: string,
): Result.Result<never, RowRejection> =>
  Result.fail({ reason: 'out-of-order', detail });

/** What a request sent, by address: its recorded context and the binding's
 *  origin (`recordedRequest.ts`). */
export type SentRequest = {
  readonly request: string;
  readonly origin: ModelOrigin;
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

/** The step after a failed attempt: another attempt (`retry`, or `unchain`,
 *  which also drops the provider continuation the vendor no longer holds),
 *  or the end of the turn as failed (`stop`). */
export type StepAfterFailure = {
  readonly kind: 'retry' | 'unchain' | 'stop';
};

/** One failed attempt of a turn, as the invoker keeps it. */
export type Failure = {
  readonly error: ModelFailure;
  readonly next: StepAfterFailure;
};

/** The automatic retries `failures` spent: one per failure but a lost
 *  chain's, which is resent once outside them. */
const spentRetries = (failures: readonly Failure[]): number =>
  Arr.countBy(failures, (failure) => failure.next.kind !== 'unchain');

/** What one failure says about the step after it. */
interface FailureFacts {
  /** The vendor no longer holds the response this attempt chained on;
   *  true only for an attempt that sent a continuation. */
  readonly unchain: boolean;
  /** The same request may succeed when sent again. */
  readonly automatic: boolean;
}

/**
 * What follows a failed attempt, given the turn's failures before it:
 * `retries` automatic resends, and a lost chain's once outside them; past
 * them, the turn ends with the failure.
 */
export function failedNext(
  before: readonly Failure[],
  facts: FailureFacts,
  retries: number,
): StepAfterFailure {
  // Once per turn: the resend after it carries no continuation.
  if (
    facts.unchain &&
    !before.some((failure) => failure.next.kind === 'unchain')
  )
    return { kind: 'unchain' };
  if (facts.automatic && spentRetries(before) < retries)
    return { kind: 'retry' };
  return { kind: 'stop' };
}

/** A call's result, as its `tool.result` row records it. */
export type ToolCallResult = Pick<
  ToolResultPayload,
  'attempt' | 'skipped' | 'result' | 'attachments'
>;

/** How far one call got, as its rows say: `issued`, no body started;
 *  `started`, the `tool.intent` of `attempt` committed, so the body may
 *  have run; `finished`, its `tool.result` committed at `at`. */
export type CallStatus =
  | { readonly kind: 'issued' }
  | { readonly kind: 'started'; readonly attempt: number }
  | ({
      readonly kind: 'finished';
      readonly at: CommitOrdinal;
    } & ToolCallResult);

/** One call of the pending response, the same record whichever issued it:
 *  the response (`script` null) or one of its `script` calls' guests, whose
 *  `script.call` row it carries. */
export type PendingCall = {
  readonly script: ScriptCallPayload | null;
  readonly status: CallStatus;
};

/** The attempt a call's rows started: 0 before any started. */
export const attemptOf = (status: CallStatus): number =>
  status.kind === 'issued' ? 0 : status.attempt;

/** A call's attempt; 0 holds what its attempts share (a script's `agent` ask). */
export type CallAttempt = Pick<
  ToolResultPayload,
  'responseId' | 'callId' | 'attempt'
>;

/** The id of the `ordinal`-th request (from 1) `at` raises: derived, never
 *  drawn, so a call's requests are found from its rows. */
export const callRequestId = (at: CallAttempt, ordinal: number): string =>
  `${at.responseId}/${at.callId}:${at.attempt}:${ordinal}`;

/** What one attempt asked: `raised` requests (ordinals 1..raised), and the
 *  `last` of them. A request is asked once: one a stop or a resume
 *  cancelled is asked again under the next ordinal. */
export interface AttemptRequests {
  readonly raised: number;
  readonly last: {
    readonly requestId: string;
    readonly request: RunRowState['requests'][string];
  } | null;
}

/** The attempt a call runs at and what it asked; `mayHaveRun`, a started
 *  body that got past what it asked ({@link resumedAttempt}); `answer`, the
 *  last request when a person answered it while no process held the run,
 *  which the attempt takes when it asks the same again. */
type ResumedAttempt = AttemptRequests & {
  readonly attempt: number;
  readonly mayHaveRun: boolean;
  readonly answer: AttemptRequests['last'];
};

/** What `at` has asked, read off the run's `requests` by derived id. */
export function attemptRequests(
  requests: RunRowState['requests'],
  at: CallAttempt,
): AttemptRequests {
  let last: AttemptRequests['last'] = null;
  for (let raised = 0; ; raised += 1) {
    const requestId = callRequestId(at, raised + 1);
    const request = requests[requestId];
    if (request === undefined) return { raised, last };
    last = { requestId, request };
  }
}

/** The attempt a resume runs an unfinished call at. Whatever was in flight
 *  counts as not done: an unstarted body runs at its next attempt, and a
 *  started one whose last request no asker read an answer to was waiting on
 *  it, so it runs again from its start and asks again. Such a request is
 *  open, cancelled when its run stopped or resumed, or answered after the
 *  run's latest activation: a person's answer to a run no process held,
 *  which that activation commits behind its `run.activate` (an asker that
 *  was waiting read its decision before any later activation). Any other
 *  started body may have run. */
export function resumedAttempt(
  state: {
    readonly requests: RunRowState['requests'];
    readonly activatedAt: number | null;
  },
  at: Omit<CallAttempt, 'attempt'>,
  status: Exclude<CallStatus, { kind: 'finished' }>,
): ResumedAttempt {
  const asked = (attempt: number) => {
    const requests = attemptRequests(state.requests, { ...at, attempt });
    const decided = requests.last?.request.decided ?? null;
    const unread =
      decided !== null &&
      decided.decision.action !== 'cancel' &&
      state.activatedAt !== null &&
      decided.at > state.activatedAt;
    return {
      attempt,
      mayHaveRun: false,
      answer: unread ? requests.last : null,
      ...requests,
    };
  };
  const next = asked(attemptOf(status) + 1);
  if (status.kind === 'issued' || next.raised > 0) return next;
  const started = asked(status.attempt);
  const decision = started.last?.request.decided?.decision ?? null;
  const waiting =
    started.last !== null &&
    (decision === null ||
      decision.action === 'cancel' ||
      started.answer !== null);
  return waiting ? started : { ...next, mayHaveRun: true };
}

/** A response whose calls are not yet all finished and delivered. */
export type PendingResponse = {
  readonly responseId: string;
  /** The message it enters history as once its calls are finished. */
  readonly assistant: Extract<HistoryMessage, { readonly role: 'assistant' }>;
  /** The response's own calls, in order. Only their results enter history:
   *  the delivering append carries one per call. */
  readonly calls: readonly DispatchFacts[];
  /** Every call by id, the response's and its scripts' alike. */
  readonly records: Readonly<Record<string, PendingCall>>;
};

/** The result of `callId` the rows committed, or null. */
export const callResultOf = (
  pending: PendingResponse,
  callId: string,
): Extract<CallStatus, { kind: 'finished' }> | null => {
  const status = pending.records[callId]?.status;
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
