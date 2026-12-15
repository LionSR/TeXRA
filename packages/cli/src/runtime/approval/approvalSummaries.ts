import {
  formatClippedList,
  type PluginTrustRequest,
  type UserQuestionPrompt,
} from '@texra-ai/worldline/schemas';
import { pluginTrustAsk, pluginTrustLines } from '@ui/copy/requestCards';

const AGENT_PROPOSAL_FILE_GROUP_MAX_FILES = 10;

/** `label: a, b +N more`, bounded to `maxFiles` names. */
export function formatAgentProposalFileGroup(
  label: string,
  files: readonly string[],
  maxFiles = AGENT_PROPOSAL_FILE_GROUP_MAX_FILES,
): string {
  return `${label}: ${formatClippedList(files, maxFiles)}`;
}

/** What trusting a plugin asks: its name and version, a warning when it
 *  carries native code, where it is, and the whole review. */
export function formatPluginTrustSummary(payload: PluginTrustRequest): string {
  return [`${pluginTrustAsk(payload)}:`, ...pluginTrustLines(payload)].join(
    '\n',
  );
}

/** A question headed by its place among the request's (`2/3 `) when it
 *  has company, as the terminal card shows it. */
export function numberedQuestionText(
  question: Pick<UserQuestionPrompt, 'question'>,
  index: number,
  count: number,
): string {
  const position = count > 1 ? `${index + 1}/${count} ` : '';
  return `${position}${question.question}`;
}
