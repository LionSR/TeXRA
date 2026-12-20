/**
 * How a declined request is worded: a command, a tool edit, a plugin
 * change, a plan or a delegation. Host-neutral.
 */

import type { DeclineDecision, ToolResult } from '@shared/schemas';
import { errorResult } from '@tools/core/result';

/**
 * The one wording of a declined request, over the union's two declining
 * cases: what the summary says about `subject` (a command, a plan, a
 * delegation), the detail that names why, and the feedback a person left for
 * the agent, which only a `reject` carries.
 */
export function declineCopy(
  subject: string,
  decision: DeclineDecision,
): {
  readonly summary: string;
  readonly detail: string | undefined;
  readonly feedback: string | undefined;
} {
  const trimmed = (value: string | null | undefined) => {
    const text = value?.trim();
    return text ? text : undefined;
  };
  switch (decision.action) {
    case 'deny':
      return {
        summary: `${subject} denied`,
        detail: trimmed(decision.reason),
        feedback: undefined,
      };
    case 'reject':
      return {
        summary: `${subject} rejected by the user`,
        detail: undefined,
        feedback: trimmed(decision.feedback),
      };
  }
}

/**
 * The result a call answers with when its request about `subject` is
 * declined: `rejected` for a person's reject, else the summary followed by
 * `target` when there is one; then `note` (what the call had asked), and a
 * deny's reason, with a reject's feedback as the instruction the
 * model reads.
 */
export function declineResult(
  subject: string,
  decision: DeclineDecision,
  wording: {
    readonly rejected: string;
    readonly target?: string;
    readonly note?: string;
  },
): Extract<ToolResult, { status: 'error' }> {
  const copy = declineCopy(subject, decision);
  const summary =
    decision.action === 'reject'
      ? wording.rejected
      : wording.target === undefined
        ? copy.summary
        : `${copy.summary}: ${wording.target}`;
  const error = [summary, wording.note, copy.detail]
    .filter(Boolean)
    .join('\n\n');
  return errorResult(error, {
    summary,
    ...(copy.feedback && { userInstruction: copy.feedback }),
  });
}
