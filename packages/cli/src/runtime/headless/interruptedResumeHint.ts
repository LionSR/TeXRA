import { TASK_ACTIONS } from '@ui/copy/nestedRuns';

import { formatResumeCommand } from '../resumeCommand';
import type { CliContext } from '../platform/cliContext';
import type { RunId } from '@texra-ai/worldline/schemas';

/** Format a copyable command after the caller has established resumability;
 *  it goes to stderr, the human-facing stream. */
export function formatInterruptedResumeHint(
  context: CliContext,
  runId: RunId,
  subject: 'session' | 'program',
): string {
  const resumeCommand = formatResumeCommand(context, runId, {
    approvalPolicy: context.approvalPolicy,
    outputFormat: subject === 'program' ? context.outputFormat : undefined,
    print: subject === 'program' && context.mode === 'headless',
  });
  return `${TASK_ACTIONS.resumeHint} ${resumeCommand}`;
}
