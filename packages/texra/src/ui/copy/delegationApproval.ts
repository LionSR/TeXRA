import { Record as EffectRecord } from 'effect';

import {
  firstSentence,
  getProposalFileGroups,
  joinFacts,
  type ApprovalBypassKind,
} from '@texra-ai/worldline/schemas';
import {
  botReviewLabels,
  type BotReview,
} from '@texra/shared/session/botReview';

/** A Bot approval shows the same destination, task, program and exact
 * instructions in a window and in a terminal. */
export function botReviewDetails(review: BotReview) {
  const { kind } = review;
  const [title, action] = botReviewLabels(review);
  const program = review.kind === 'start' && review.program;
  const fields: readonly { label: string; value: string; id?: string }[] =
    review.kind === 'slack'
      ? [
          { label: 'From', value: `@${review.member}` },
          { label: 'To', value: review.channel },
          ...(review.thread ? [{ label: 'Thread', value: review.thread }] : []),
        ]
      : [
          { label: 'Project', value: review.project },
          ...(review.kind === 'send'
            ? [{ label: 'Task', value: review.title, id: review.task }]
            : []),
          ...(review.kind === 'start'
            ? [
                { label: 'Agent', value: review.agent },
                { label: 'Model', value: review.model },
              ]
            : []),
          ...(program
            ? [
                {
                  label: 'Program',
                  value: `${program.name} can edit files and run commands.`,
                },
                ...getProposalFileGroups(program).flatMap(({ label, files }) =>
                  files.map((value) => ({ label, value })),
                ),
              ]
            : []),
        ];
  return {
    title,
    action,
    fields,
    label: kind === 'send' || kind === 'slack' ? 'Message' : 'Instructions',
    text: 'instruction' in review ? review.instruction : undefined,
  };
}

/**
 * What each run-scoped grant approves, one noun per approval kind: edits,
 * commands, agent work. The approval cards' Approve ▾ menu, the header's
 * grant chips and the CLI's `/status` and status bar name the same grant
 * with the same noun. Declared in the one order grants are listed in on every surface.
 */
export const RUN_GRANT_NOUN = Object.freeze({
  toolEdit: 'edits',
  bash: 'commands',
  superYolo: 'agent work',
} as const satisfies Record<ApprovalBypassKind, string>);

/** The one order grants are listed in, read off {@link RUN_GRANT_NOUN}, so a
 *  new grant kind cannot compile without it. */
export const RUN_GRANT_ORDER: readonly ApprovalBypassKind[] = Object.freeze(
  EffectRecord.keys(RUN_GRANT_NOUN),
);

/** The approval card's grant item, e.g. "Approve all edits in this task". */
export const runGrantLabel = (kind: ApprovalBypassKind): string =>
  `Approve all ${RUN_GRANT_NOUN[kind]} in this task`;

/** The CLI card's `a` row for a grant, in full and where the card is
 *  compact. */
export const runGrantCliAction = (kind: ApprovalBypassKind) => ({
  full: `approve ${RUN_GRANT_NOUN[kind]} for this task`,
  compact: `all ${RUN_GRANT_NOUN[kind]}`,
});

/**
 * A grant once given: granting has one home (the approval card's Approve ▾,
 * the CLI card's `a`); the header's read-only chip and the CLI's
 * `/approval` show it and revoke it.
 */
export const RUN_GRANT_COPY = Object.freeze({
  label: (kind: ApprovalBypassKind) => `Auto: ${RUN_GRANT_NOUN[kind]}`,
  /** The one chip a narrow header shows for every grant on. */
  compactLabel: 'Auto',
  tooltip: (kinds: readonly ApprovalBypassKind[]) =>
    `This task approves ${kinds.map((kind) => RUN_GRANT_NOUN[kind]).join(', ')} without asking. Remove to ask again.`,
  revoke: (kind: ApprovalBypassKind) =>
    `Stop auto-approving ${RUN_GRANT_NOUN[kind]}`,
});

/** Host-specific user copy for the delegated-work approval grant. */
export const DELEGATION_APPROVAL_COPY = Object.freeze({
  cliExplanation:
    'Press y to approve only this agent. Press a to approve agent work, file edits, and commands for this task. Other prompts still ask.',
  progressViewToggle:
    'Auto-approve later agent work, file edits, and shell commands in this task',
} as const);

/**
 * A chat child a call proposes, as every approval surface shows it: its name
 * and the tools it asks for, the first sentence of its system text, then
 * the whole text on request.
 */
export const CHILD_AGENT_COPY = Object.freeze({
  heading: (label: string, tools: readonly string[]) =>
    joinFacts([
      `Agent '${label}'`,
      `tools: ${tools.length > 0 ? tools.join(', ') : 'none'}`,
    ]),
  /** A card's summary of the child's system text. */
  summary: firstSentence,
  promptLabel: 'System prompt',
  instructionLabel: 'Instructions',
});

/**
 * Host-specific user copy for the plan "Run as goal" grant. Commands-only is
 * the shared default; the CLI may explicitly broaden one goal to commands,
 * edits, and delegated work. `progressViewExplanation` is the clause that
 * follows the bolded action name in the panel, so it opens mid-sentence.
 */
export const PLAN_GOAL_COPY = Object.freeze({
  action: 'Run as goal',
  progressViewExplanation:
    'runs until the plan is complete or needs input. Only Bash commands are auto-approved.',
  budget: (usd: number) =>
    usd === 0 ? 'No spending limit' : `$${usd} goal budget`,
  cliNotice: 'r approves Bash, a approves all work.',
} as const);
