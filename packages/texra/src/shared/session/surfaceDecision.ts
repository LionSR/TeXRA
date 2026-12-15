/**
 * What a surface offers and sends for a pending request: the answers each
 * kind offers ({@link REQUEST_ACTIONS}) and the `request.decide` or
 * `host.request` case one decision names. The progress view's request
 * panels, the TUI's approval modal and the headless prompt read here, so one
 * answer means one thing on all of them.
 *
 * Pure and host-neutral: it reaches the harness's schemas and the two request
 * protocols, and nothing else.
 */

import {
  type RequestPayload,
  type RequestDecision,
  type PendingRequest,
  type RuntimeCommand,
} from '@texra-ai/worldline/schemas';
import type { DecisionOf } from '@texra-ai/worldline/plugins';

import type { HostCommand } from './hostRequest';

/**
 * Surface-only approval action emitted by the run-grant item and `a` key on
 * the command, edit and agent-proposal prompts. It never becomes a durable
 * decision: {@link approvalDecisionDelivery} sends it as a plain approve that
 * turns on, for the run, the grant that answers the request.
 */
export const APPROVE_SESSION_ACTION = 'approveSession';

/** A tool-edit prompt's verbs over the preview the host staged; they leave
 *  the request pending. Its approval is the host's `toolEdit` verb too, but
 *  the panel sends that one itself. */
type ToolEditPreviewAction = Exclude<
  Extract<HostCommand, { kind: 'toolEdit' }>['action'],
  'approve'
>;

/** A decision the run answers: a durable {@link RequestDecision} or the
 *  run-grant approval. All a surface with no staged preview emits. */
export type RunDecision =
  | RequestDecision
  | { readonly action: typeof APPROVE_SESSION_ACTION };

/**
 * What a surface emits for one request: a {@link RunDecision} or a
 * tool-edit preview verb.
 */
export type SurfaceDecision =
  | RunDecision
  | { readonly action: ToolEditPreviewAction };

/** How a prompt declines: with a note the agent reads (`reject`), or by
 *  passing on it (`skip`). */
export type RequestDecline = 'reject' | 'skip';

const APPROVE = Object.freeze({ action: 'approve' });

/**
 * The answers each request kind offers, by the key every surface binds them
 * to: `y` the primary answer (none for a question, whose answers are its
 * form's), `n` how it declines, and the kind's own keys. The words for `y`
 * and `n` are `@ui/copy/requestCards`'; what a key sends is this table's. The `a` run grant of a kind
 * with a bypass is {@link APPROVE_SESSION_ACTION}. Each key but
 * `n` is typed as a decision its kind takes (`DecisionOf`), so one the
 * harness would reject fails to compile here; `n` is a decline name that
 * {@link declineDecision} turns into the decision, and is not checked per
 * kind.
 */
export const REQUEST_ACTIONS = Object.freeze({
  bash: Object.freeze({ y: APPROVE, n: 'reject' }),
  toolEdit: Object.freeze({ y: APPROVE, n: 'reject' }),
  proposal: Object.freeze({ y: APPROVE, n: 'reject' }),
  planApproval: Object.freeze({
    y: APPROVE,
    n: 'reject',
    /** Run as goal, auto-approving commands only. */
    r: Object.freeze({ action: 'approve_and_goal' }),
    /** Run as goal, also approving edits and agent work. */
    a: Object.freeze({ action: 'approve_and_goal', autoApproveAll: true }),
  }),
  userQuestion: Object.freeze({ n: 'skip' }),
  pluginTrust: Object.freeze({ y: APPROVE, n: 'reject' }),
}) satisfies {
  readonly [K in RequestPayload['kind']]: {
    readonly n: RequestDecline;
    readonly [key: string]: DecisionOf<K> | RequestDecline;
  };
};

/** The decision a `kind` request's decline sends, with the user's note on
 *  it when there is one. */
export function declineDecision(
  kind: RequestPayload['kind'],
  note?: string,
): RequestDecision {
  const decline: RequestDecline = REQUEST_ACTIONS[kind].n;
  switch (decline) {
    case 'reject':
      return { action: 'reject', feedback: note };
    case 'skip':
      return { action: 'skip', feedback: note };
  }
}

/**
 * The `request.decide` one decision sends for `request`: a session-wide
 * approval is the approval with the `grant` that answers the request;
 * everything else is the decision itself.
 */
export function runDecisionRequest(
  request: PendingRequest,
  decision: RunDecision,
): RuntimeCommand {
  const { runId, requestId } = request;
  if (decision.action !== APPROVE_SESSION_ACTION)
    return { kind: 'request.decide', runId, requestId, decision };
  // The grant that answers the request, or none: a person answers it.
  const grant = request.answeredBy;
  if (grant === 'person') {
    throw new Error(
      `A ${request.payload.kind} request has no session bypass to enable.`,
    );
  }
  return {
    kind: 'request.decide',
    runId,
    requestId,
    decision: { action: 'approve' },
    grant,
  };
}

/**
 * The wire case a decision names: a request to the run's runtime
 * ({@link runDecisionRequest}), or a capability only the host can perform.
 * A tool edit's preview verbs act on the preview the host staged and leave
 * the request pending, so they are the only ones that name a host case.
 */
export function approvalDecisionDelivery(
  request: PendingRequest,
  decision: SurfaceDecision,
): { readonly runtime: RuntimeCommand } | { readonly host: HostCommand } {
  switch (decision.action) {
    case 'openDiff':
    case 'showLatexdiff':
    case 'previewProposed':
      return {
        host: {
          kind: 'toolEdit',
          requestId: request.requestId,
          action: decision.action,
        },
      };
    default:
      return { runtime: runDecisionRequest(request, decision) };
  }
}
