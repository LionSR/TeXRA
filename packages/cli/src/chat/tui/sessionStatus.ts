import type { BillingRoute } from '@texra-ai/llm';
import {
  runViewOf,
  truncateSummary,
  isEmptyUsage,
  runBypasses,
  childRuns,
  modelSelectionLabel,
} from '@texra-ai/worldline/schemas';
import { OWN_API_KEYS, usageRouteBadge } from '@ui/copy/modelAccess';
import { formatApprovalPolicy } from '@ui/copy/approvalPolicy';
import { RUN_GRANT_NOUN, RUN_GRANT_ORDER } from '@ui/copy/delegationApproval';
import { usageCostLabel } from '@ui/copy/modelAccess';
import { OWN_USAGE_LABEL, agentsSpent } from '@ui/copy/tokenUsage';
import { runStatus } from '@ui/copy/runStatus';
import { nestedRollupLabel } from '@ui/copy/nestedRuns';

import {
  formatResumeCommand,
  type ResumeInvocation,
} from '../../runtime/resumeCommand';
import type {
  ApprovalPolicy,
  RunView,
  SessionView,
} from '@texra-ai/worldline/schemas';

const QUEUED_MESSAGE_STATUS_LENGTH = 160;

/** What `/status` prints that the session view does not hold. */
interface CliSessionStatusInput {
  readonly agent: string;
  /** The session's model, shown until a run records its own. */
  readonly model: string;
  /** The effective reasoning setting on the model's current route, if any. */
  readonly modelReasoning?: string;
  /** The route the next request would take; a run's completed request
   *  cannot change route, so its own outranks this one. */
  readonly modelAccess: BillingRoute | undefined;
  /** Skill names in effect for the focused tool-use stream, newest snapshot. */
  readonly activeSkills: readonly string[];
  /** Root run id, when a run has started. Surfaces the resume command
   *  mid-session instead of only in the exit hint. */
  readonly sessionId?: string;
  readonly invocation: ResumeInvocation;
  readonly approvalPolicy: ApprovalPolicy;
}

/** The task that owns the displayed run's spend, including all its agents. */
export function taskOf(
  view: Pick<SessionView, 'runs'>,
  run: RunView | undefined,
): RunView | undefined {
  const root = run?.ancestors[0];
  return root ? runViewOf(view, root.id) : run;
}

function costStatusLines(
  view: SessionView,
  run: RunView | undefined,
): string[] {
  const task = taskOf(view, run);
  if (!task || isEmptyUsage(task.treeUsage)) return [];
  const cost = `cost: ${usageCostLabel(task.treeUsage)}`;
  if (!agentsSpent(task.usage, task.treeUsage)) return [cost];
  return [
    `${cost}, agents included`,
    `  ${OWN_USAGE_LABEL.toLowerCase()}: ${usageCostLabel(task.usage)}`,
    ...childRuns(view, task)
      .filter((child) => !isEmptyUsage(child.treeUsage))
      .map((child) => `  ${child.label}: ${usageCostLabel(child.treeUsage)}`),
  ];
}

function queuedMessageStatusLines(messages: readonly string[]): string[] {
  if (messages.length === 0) return ['queued messages: 0'];

  return [
    `queued messages: ${messages.length}`,
    ...messages.map(
      (message, index) =>
        `${index + 1}. ${truncateSummary(
          message,
          QUEUED_MESSAGE_STATUS_LENGTH,
        )}`,
    ),
  ];
}

/** The `/status` notice for `run`, the run the chat is focused on; undefined
 *  before one starts. Its status, spend, grants, agents and queued messages
 *  are read off the view. */
export function formatCliSessionStatus(
  view: SessionView,
  run: RunView | undefined,
  input: CliSessionStatusInput,
): string {
  // The grants given with `a` on a card, named as the cards and the
  // extension's header chips name them.
  const bypasses = run && runBypasses(view, run.id);
  const bypassLabels = RUN_GRANT_ORDER.filter(
    (kind) => bypasses?.[kind] === true,
  ).map((kind) => RUN_GRANT_NOUN[kind]);
  return [
    `agent: ${input.agent}`,
    `model: ${modelSelectionLabel(run?.model ?? input.model)}`,
    ...(input.modelReasoning ? [`reasoning: ${input.modelReasoning}`] : []),
    `model access: ${usageRouteBadge(run?.usage.usageRoute ?? input.modelAccess)?.label ?? OWN_API_KEYS.inline}`,
    `approval: ${formatApprovalPolicy(input.approvalPolicy)}`,
    ...(bypassLabels.length > 0
      ? [`auto-approvals: ${bypassLabels.join(', ')}`]
      : []),
    `status: ${run ? runStatus(run).word : 'not started'}`,
    ...costStatusLines(view, run),
    // Agents, commands and scripts alike: the rollup counts every kind.
    ...(run && run.rollup.running > 0
      ? [`nested: ${nestedRollupLabel(run.rollup)}`]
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
    ...queuedMessageStatusLines(
      (run?.queuedFollowUps ?? []).map((followUp) => followUp.text),
    ),
  ].join('\n');
}
