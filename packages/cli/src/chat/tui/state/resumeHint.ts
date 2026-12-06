import {
  formatCount,
  isEmptyUsage,
  type RunId,
  type TokenUsageStats,
} from '@texra-ai/worldline/schemas';
import { usageCostLabel } from '@ui/copy/modelAccess';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';
import { visibleTokenStats } from '@ui/copy/tokenUsage';

import {
  formatResumeCommand,
  type ResumeCommandOptions,
  type ResumeInvocation,
} from '../../../runtime/resumeCommand';

function formatResumeUsage(
  usage: TokenUsageStats | undefined,
): string | undefined {
  if (!usage || isEmptyUsage(usage)) return undefined;
  // The counters the progress view's usage strip shows, exact.
  const tokens = visibleTokenStats(usage)
    .map(({ label, value }) => `${formatCount(value)} ${label.toLowerCase()}`)
    .join(', ');
  // A task that never reached a model has no cost to state.
  const costLine =
    usage.cost > 0 || usage.usageRoute !== undefined
      ? usageCostLabel(usage)
      : undefined;
  return costLine
    ? `Token usage: ${tokens}\nTask cost: ${costLine}`
    : `Token usage: ${tokens}`;
}

/** The exit hint: the task's usage (the root run's and every descendant's),
 *  then the one command that resumes its root run (a child resumes through
 *  its parent). */
export function formatResumeHint(
  runId: RunId,
  usage: TokenUsageStats | undefined,
  invocation: ResumeInvocation,
  commandOptions: ResumeCommandOptions,
): string {
  return [
    formatResumeUsage(usage),
    TASK_ACTIONS.resumeHint,
    `  ${formatResumeCommand(invocation, runId, commandOptions)}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}
