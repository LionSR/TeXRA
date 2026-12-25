/**
 * The shape of a session's approvals: a run's grants, the policy its
 * requests are decided under, whether anyone here can answer one, and the
 * requests waiting on a person here. Built by `sessionApprovals`
 * (`runGrants.ts`); its tag is `Approvals`
 * (`shared/session/runHistory.ts`). The runtime says who answers each
 * request (`agent/runtime/requests.ts`); this service decides it.
 */

import type {
  ApprovalBypassKind,
  ApprovalGrants,
} from '@shared/approvalBypassKind';
import type { ApprovalPolicy } from '@shared/approvalPolicy';
import type {
  AnsweredBy,
  HookOutcome,
  RequestDecision,
  RunId,
  ToolEditContent,
} from '@shared/schemas';
import type { Effect } from 'effect';
import type {
  DatabaseAggregateClosed,
  DatabaseReadFailed,
  DatabaseWriteFailed,
} from './database';
import type { Rejected } from './runtimeRequest';
import type { PendingRequest } from './sessionView';

/** What a call's `PreToolUse` hooks answered, if anything: a denial ends
 *  the call before it asks. */
export type HookAnswer =
  | Exclude<HookOutcome['decision'], 'deny' | null>
  | undefined;

/**
 * What a request asks, as the policy reads it: an operation (which the
 * grant `answeredBy` names may answer, with what the call's `PreToolUse`
 * hooks said), or a question only a person can answer.
 */
export type ApprovalAsk =
  | {
      readonly kind: 'operation';
      readonly answeredBy: AnsweredBy;
      readonly hook: HookAnswer;
    }
  | { readonly kind: 'question' };

/** The policy's answer: run unasked, show a person the prompt, or deny with
 *  the reason the request records. */
export type ApprovalDecision =
  | 'allow'
  | 'present'
  | { readonly action: 'deny'; readonly reason: string };

/** A request waiting on a person here, and what `request.preview` shows of
 *  it (`SessionApprovals.waiting`). */
export interface WaitingRequest {
  readonly request: PendingRequest;
  readonly preview: ToolEditContent | undefined;
}

/**
 * The session's approvals: the run's grants, and the requests the runs
 * held here wait on a person for. Enforcement reads {@link bypass}; every
 * grant change goes through {@link change}. A waiting request lives in this
 * process alone ({@link ask}), as in Codex and opencode: nothing of it is
 * stored, so a call that was waiting when its process exited asks again
 * only if it runs again.
 */
export interface SessionApprovals {
  /** Whether one kind's prompts are bypassed for a run, read from the view. */
  bypass(runId: RunId, kind: ApprovalBypassKind): boolean;
  /**
   * Whether anyone here can answer a request: an attached host with an
   * approval handler can, one that says it cannot prompt cannot, and
   * otherwise the session's open says (`answeredFromView`).
   */
  readonly answerable: boolean;
  /**
   * The policy's answer for `ask` of `runId`, read now: its policy and
   * grants along `line`, the run's ancestry in the view unless given (a
   * run that is opening reads its own uncommitted grants), and whether
   * anyone here can answer.
   */
  decide(
    runId: RunId,
    ask: ApprovalAsk,
    line?: readonly ApprovalGrants[],
  ): ApprovalDecision;
  /** Update grants in one transaction, returning once durable and applied.
   *  An unchanged grant writes nothing. A grant turned on then answers
   *  every request waiting here it covers, unless the request says only a
   *  person answers it. */
  change(
    runId: RunId,
    edit: (grants: ApprovalGrants) => ApprovalGrants,
  ): Effect.Effect<
    void,
    DatabaseAggregateClosed | DatabaseReadFailed | DatabaseWriteFailed
  >;
  /**
   * Decide the request ({@link decide}) in the step that would list it, so
   * a grant recorded since the asker last read the policy answers it, and
   * deny it or approve it at once where the policy says so. A request a
   * person must answer gets a fresh id and waits for that answer: the
   * session view lists it until it is answered or its asker is
   * interrupted. `hook` is what the call's hooks said; `preview` is what
   * `request.preview` shows of it.
   */
  ask(
    request: Omit<PendingRequest, 'requestId'> & { readonly hook: HookAnswer },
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
   * `Rejected` when the request does not take the decision or the grant.
   * A decision that comes with a grant (`grant`, "approve all in this
   * task") records the grant first, which answers the run's other waiting
   * requests it covers, and then gives this one its own decision.
   */
  answer(
    runId: RunId,
    requestId: string,
    decision: RequestDecision,
    grant?: ApprovalBypassKind,
  ): Effect.Effect<
    boolean,
    | Rejected
    | DatabaseAggregateClosed
    | DatabaseReadFailed
    | DatabaseWriteFailed
  >;
  /**
   * The approval policy `runId`'s requests are decided under: the
   * project's persisted `approvalPolicy`, read at each call, narrowed
   * by the strictest launch limit on the run's ancestry (`runPolicy`).
   * The persisted setting is the one owner of a project's policy; a client
   * changes it by writing that setting, never by telling a session, and a
   * launch widens it only for its own run, by its grants (an Auto-approve
   * launch). Without a run, the project's policy.
   */
  policy(runId?: RunId): ApprovalPolicy;
}
