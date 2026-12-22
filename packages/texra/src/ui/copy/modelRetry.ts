/**
 * What happens next on a task whose model call failed, in every host's
 * words: the automatic retry it is waiting for, the reset of the plan that
 * ran out, or a person's Try again. Why the call failed is `modelAccess.ts`'s
 * to say.
 */
import {
  formatCompactDuration,
  usedUpPlanOf,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { modelFailureReason } from '@ui/copy/modelAccess';
import type { StatusLook } from '@ui/copy/runStatus';
import { formatResetDuration } from '@ui/copy/subscriptionUsage';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';

/** The one label of sending a failed turn again. */
export const TRY_AGAIN = 'Try again';

/** Which retry comes next and why, as a line without a clock says it. */
export const retryAttemptText = ({
  attempt,
  of,
  failure,
}: NonNullable<RunView['retrying']>): string =>
  `(attempt ${attempt} of ${of}): ${modelFailureReason(failure)}`;

/** What happens next, and how it is painted. */
interface RetryNotice extends StatusLook {
  readonly text: string;
}

/** What happens next on `run`, read at `now`; undefined where no model
 *  call failed. */
export function retryNotice(
  { retrying, standing }: Pick<RunView, 'retrying' | 'standing'>,
  now: number,
): RetryNotice | undefined {
  if (retrying !== null) {
    // Whole seconds left, so the last one reads `1s` and not `0s`.
    const left = Math.ceil((retrying.at - now) / 1000) * 1000;
    const when = left > 0 ? `in ${formatCompactDuration(left)}` : 'now';
    return {
      tone: 'warning',
      glyph: 'clock',
      text: `Retrying ${when} ${retryAttemptText(retrying)}`,
    };
  }
  if (standing.kind !== 'waiting' || standing.failed === undefined)
    return undefined;
  const { failure, resendAt } = standing.failed;
  if (resendAt !== undefined && resendAt > now)
    return {
      tone: 'warning',
      glyph: 'clock',
      text: standing.held
        ? `Continues in ${formatResetDuration(resendAt - now)}, after the limit resets (${formatShortDateTime(resendAt)}).`
        : `The limit resets ${formatShortDateTime(resendAt)}.`,
    };
  const used = usedUpPlanOf(failure);
  if (used === undefined)
    return {
      tone: 'danger',
      text: 'The task stopped before it finished answering.',
    };
  if (resendAt !== undefined)
    return { tone: 'neutral', text: 'The limit has reset.' };
  return {
    tone: 'warning',
    glyph: 'clock',
    text:
      used.resetAt === undefined
        ? 'The reset time is unknown, so the task does not continue by itself.'
        : 'The task does not continue by itself.',
  };
}
