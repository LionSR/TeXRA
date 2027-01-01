/**
 * The shape of a session's approvals: whether anyone here can answer a
 * request, and the requests waiting on a person here. Built by
 * `sessionApprovals` (`agent/runtime/waitingRequests.ts`); its tag is
 * `Approvals` (`shared/session/runHistory.ts`). The runtime says which
 * requests a person answers (`agent/runtime/requests.ts`).
 */

import type { RequestDecision, RunId, ToolEditContent } from '@shared/schemas';
import type { Effect } from 'effect';
import type { Rejected } from './runtimeRequest';
import type { PendingRequest } from './sessionView';

/** A request waiting on a person here, and what `request.preview` shows of
 *  it (`SessionApprovals.waiting`). */
export interface WaitingRequest {
  readonly request: PendingRequest;
  readonly preview: ToolEditContent | undefined;
}

/**
 * The requests the runs held here wait on a person for. A waiting request
 * lives in this process alone ({@link ask}), as in Codex and opencode:
 * nothing of it is stored, so a call that was waiting when its process
 * exited asks again only if it runs again.
 */
export interface SessionApprovals {
  /**
   * Whether anyone here can answer a request: an attached host with an
   * approval handler can, one that says it cannot prompt cannot, and
   * otherwise the session's open says (`answeredFromView`).
   */
  readonly answerable: boolean;
  /**
   * Put the request to a person, and wait for the answer: it gets a fresh
   * id, and the session view lists it until it is answered or its asker is
   * interrupted. Where nobody can answer it is denied. `preview` is what
   * `request.preview` shows of it.
   */
  ask(
    request: Omit<PendingRequest, 'requestId'>,
    preview?: ToolEditContent,
  ): Effect.Effect<RequestDecision>;
  /** The request of `runId` waiting here under `requestId`, unanswered. */
  waiting(
    runId: RunId,
    requestId: string,
  ): Effect.Effect<WaitingRequest | undefined>;
  /**
   * Give the request waiting under `requestId` of `runId` its answer: false
   * when none waits under that id, or one was given already, and
   * `Rejected` when the request does not take the decision.
   */
  answer(
    runId: RunId,
    requestId: string,
    decision: RequestDecision,
  ): Effect.Effect<boolean, Rejected>;
}
