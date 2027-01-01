import {
  firstSentence,
  getProposalFileGroups,
  joinFacts,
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
