/**
 * What a surface offers and sends for a pending request: the answers each
 * kind offers ({@link REQUEST_ACTIONS}) and the decision each sends. The
 * progress view's request
 * panels, the TUI's approval modal and the headless prompt read here, so one
 * answer means one thing on all of them.
 *
 * Pure and host-neutral: it reaches the harness's schemas and the two request
 * protocols, and nothing else.
 */

import {
  type RequestPayload,
  type RequestDecision,
} from '@texra-ai/worldline/schemas';
import type { DecisionOf } from '@texra-ai/worldline/plugins';

import type { HostCommand } from './hostRequest';

/** A preview action leaves the request pending. Approval applies the edit. */
type ToolEditPreviewAction = Exclude<
  Extract<HostCommand, { kind: 'toolEdit' }>['action'],
  'approve'
>;

/**
 * What a surface emits for one request: a {@link RequestDecision} or a
 * tool-edit preview verb.
 */
export type SurfaceDecision =
  | RequestDecision
  | { readonly action: ToolEditPreviewAction };

/** How a prompt declines: with a note the agent reads (`reject`), or by
 *  passing on it (`skip`). */
export type RequestDecline = 'reject' | 'skip';

const APPROVE = Object.freeze({ action: 'approve' });

/**
 * The answers each request kind offers, by the key every surface binds them
 * to: `y` the primary answer (none for a question, whose answers are its
 * form's) and `n` how it declines. The words for both are
 * `@ui/copy/requestCards`'; what a key sends is this table's. `y` is
 * typed as a decision its kind takes (`DecisionOf`), so one the harness
 * would reject fails to compile here; `n` is a decline name that
 * {@link declineDecision} turns into the decision, and is not checked per
 * kind.
 */
export const REQUEST_ACTIONS = Object.freeze({
  bash: Object.freeze({ y: APPROVE, n: 'reject' }),
  toolCall: Object.freeze({ y: APPROVE, n: 'reject' }),
  toolEdit: Object.freeze({ y: APPROVE, n: 'reject' }),
  proposal: Object.freeze({ y: APPROVE, n: 'reject' }),
  userQuestion: Object.freeze({ n: 'skip' }),
  pluginTrust: Object.freeze({ y: APPROVE, n: 'reject' }),
}) satisfies {
  readonly [K in RequestPayload['kind']]: {
    readonly y?: DecisionOf<K>;
    readonly n: RequestDecline;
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
