import type { UsageRoute } from '@texra-ai/worldline/schemas';
import {
  truncateSummary,
  isEmptyUsage,
  runBypasses,
  childRuns,
  modelSelectionLabel,
} from '@texra-ai/worldline/schemas';
import { OWN_API_KEYS, usageRouteBadge } from '@ui/copy/modelAccess';
import { approvalPolicyLabel } from '@ui/copy/approvalPolicy';
import { RUN_GRANT_NOUN, RUN_GRANT_ORDER } from '@ui/copy/delegationApproval';
import { usageCostLabel } from '@ui/copy/modelAccess';
import { OWN_USAGE_LABEL, agentsSpent } from '@ui/copy/tokenUsage';
import { runStatus } from '@ui/copy/runStatus';
import { nestedRollupLabel } from '@ui/copy/nestedRuns';
import {
  queuedMessageLine,
  queuedMessagesTitle,
} from '@ui/copy/queuedMessages';

import { safeTerminalText } from '../../runtime/terminal/terminalText';
import {
  formatResumeCommand,
  type ResumeInvocation,
} from '../../runtime/resumeCommand';
import type {
  ApprovalPolicy,
  QueuedMessage,
  RunView,
  SessionListing,
} from '@texra-ai/worldline/schemas';

const QUEUED_MESSAGE_STATUS_LENGTH = 160;

/** What `/status` prints that the session view does not hold. */
interface CliSessionStatusInput {
  readonly agent: string;
  /** The session's model, shown until a run records its own. */
  readonly model: string;
  /** The effective reasoning setting on the model's current route, if any. */
  readonly modelReasoning: string | undefined;
  /** The route the next request would take, or in words who else pays or why
   *  none can be sent; a run's completed request cannot change route, so its
   *  own outranks this one. */
  readonly modelAccess: UsageRoute | { readonly label: string } | undefined;
  /** Skill names in effect for the focused tool-use stream, newest snapshot. */
  readonly activeSkills: readonly string[];
  /** Root run id, when a run has started. Surfaces the resume command
   *  mid-session instead of only in the exit hint. */
  readonly sessionId: string | undefined;
  readonly invocation: ResumeInvocation;
  readonly approvalPolicy: ApprovalPolicy;
}

function costStatusLines(
  view: SessionListing,
  run: RunView | undefined,
): string[] {
  if (!run || isEmptyUsage(run.treeUsage)) return [];
  const cost = `cost: ${usageCostLabel(run.treeUsage)}`;
  if (!agentsSpent(run.usage, run.treeUsage)) return [cost];
  return [
    `${cost}, agents included`,
    `  ${OWN_USAGE_LABEL.toLowerCase()}: ${usageCostLabel(run.usage)}`,
    ...childRuns(view, run)
      .filter((child) => !isEmptyUsage(child.treeUsage))
      .map((child) => `  ${child.label}: ${usageCostLabel(child.treeUsage)}`),
  ];
}

function queuedMessageStatusLines(
  messages: readonly QueuedMessage[],
): string[] {
  if (messages.length === 0) return [];

  // Headed as the panel above the input heads the same list, wake-up notes
  // included: each line says which one it is.
  return [
    queuedMessagesTitle(messages.length),
    ...messages.map(
      (message, index) =>
        `${index + 1}. ${truncateSummary(
          safeTerminalText(queuedMessageLine(message)),
          QUEUED_MESSAGE_STATUS_LENGTH,
        )}`,
    ),
  ];
}

/** The `/status` notice for `run`, the run the chat is focused on; undefined
 *  before one starts. Its status, spend, grants, agents and queued messages
 *  are read off the view. */
export function formatCliSessionStatus(
  view: SessionListing,
  run: RunView | undefined,
  input: CliSessionStatusInput,
): string {
  // The grants given with `a` on a card, named as the cards and the
  // extension's header chips name them.
  const bypasses = run && runBypasses(view, run.id);
  const bypassLabels = RUN_GRANT_ORDER.filter(
    (kind) => bypasses?.[kind] === true,
  ).map((kind) => RUN_GRANT_NOUN[kind]);
  const access = run?.usage.usageRoute ?? input.modelAccess;
  const model = run ? run.modelLabel : modelSelectionLabel(input.model);
  return [
    `agent: ${input.agent}`,
    ...(model === null ? [] : [`model: ${model}`]),
    ...(model !== null && input.modelReasoning
      ? [`reasoning: ${input.modelReasoning}`]
      : []),
    `model access: ${typeof access === 'object' ? access.label : (usageRouteBadge(access)?.label ?? OWN_API_KEYS.inline)}`,
    `approval: ${approvalPolicyLabel(input.approvalPolicy)}`,
    ...(bypassLabels.length > 0
      ? [`auto-approvals: ${bypassLabels.join(', ')}`]
      : []),
    `status: ${run ? runStatus(run).word : 'not started'}`,
    ...costStatusLines(view, run),
    // Agents, commands and scripts alike; a script's own calls are left out.
    ...(run && run.rollup.dispatched.running > 0
      ? [`nested: ${nestedRollupLabel(run.rollup.dispatched)}`]
      : []),
    ...(input.activeSkills.length > 0
      ? [`skills: ${input.activeSkills.join(', ')}`]
      : []),
    ...(input.sessionId
      ? [
          `task: ${input.sessionId}`,
          `resume later with: ${formatResumeCommand(
            input.invocation,
            input.sessionId,
            { approvalPolicy: input.approvalPolicy },
          )}`,
        ]
      : []),
    ...queuedMessageStatusLines(run?.queuedFollowUps ?? []),
  ].join('\n');
}
