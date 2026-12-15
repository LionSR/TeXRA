/**
 * The shape of a session's approvals: a run's grants, the policy its
 * requests are decided under, and the requests waiting on a person here.
 * Built by `sessionApprovals`
 * (`runGrants.ts`); its tag is `Approvals`
 * (`shared/session/runHistory.ts`). The one reading of the policy for an
 * operation is `operationPermission` (`agent/runtime/requests.ts`).
 */

import type {
  ApprovalBypasser,
  ApprovalBypassKind,
  ApprovalGrants,
} from '@shared/approvalBypassKind';
import type { ApprovalPolicy } from '@shared/approvalPolicy';
import type {
  HookOutcome,
  RequestDecision,
  RunId,
  SessionRowDraft,
  ToolEditContent,
} from '@shared/schemas';
import type { Effect } from 'effect';
import type {
  DatabaseAggregateClosed,
  DatabaseReadFailed,
  DatabaseWriteFailed,
} from './database';
import type { PendingRequest } from './sessionView';

/** Each operation a run asks permission for (`OPERATIONS` in
 *  `agent/runtime/requests.ts`, which names who answers it): `trust` is
 *  trusting a plugin's native code, which only a person answers. */
export type ApprovalOperation =
  | 'bash'
  | 'call'
  | 'toolEdit'
  | 'plan'
  | 'proposal'
  | 'trust';

/** What a call's `PreToolUse` hooks answered, if anything: a denial ends
 *  the call before it asks. */
export type HookAnswer =
  | Exclude<HookOutcome['decision'], 'deny' | null>
  | undefined;

/** A request waiting on a person here, and what `request.preview` shows of
 *  it (`SessionApprovals.waiting`). */
interface WaitingRequest {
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
  /** Who bypasses one kind's prompts for a run, read from the view. */
  bypass(runId: RunId, kind: ApprovalBypassKind): ApprovalBypasser | null;
  /** Update grants in one transaction, returning once durable and applied.
   *  An unchanged grant writes nothing. A grant turned on then answers
   *  every request waiting here it covers, unless the request says only a
   *  person answers it, or it is `except`: a request of `runId` a person's
   *  decision answers beside the grant. */
  change(
    runId: RunId,
    edit: (grants: ApprovalGrants) => ApprovalGrants,
    except?: string,
  ): Effect.Effect<
    void,
    DatabaseAggregateClosed | DatabaseReadFailed | DatabaseWriteFailed
  >;
  /** Grants committed beside `run.activate`, read from the run's and its
   *  ancestors' rows, never from a view that may lag. */
  activationRows(
    runId: RunId,
  ): Effect.Effect<readonly SessionRowDraft[], DatabaseReadFailed>;
  /**
   * Wait for a person's answer to `request`, listed in the session view
   * (its `local` input) while its asker waits and gone once it is answered
   * or its asker is interrupted (its run stopped, its session closed). A
   * grant that answers it is read as it is listed, so one turned on since
   * its asker read the policy approves it at once. `preview` is what
   * `request.preview` shows of it.
   */
  ask(
    request: PendingRequest,
    preview?: ToolEditContent,
  ): Effect.Effect<RequestDecision>;
  /** The request of `runId` waiting here under `requestId`, unanswered. */
  waiting(runId: RunId, requestId: string): WaitingRequest | undefined;
  /** Give the request waiting under `requestId` of `runId` its answer:
   *  false when none waits under that id, or one was given already. */
  answer(runId: RunId, requestId: string, decision: RequestDecision): boolean;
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
