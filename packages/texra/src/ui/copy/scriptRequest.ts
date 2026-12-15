import {
  DETAIL_SEPARATOR,
  countLines,
  formatResultCount,
  truncateSummary,
  type AgentProposalRequest,
  joinFacts,
} from '@texra-ai/worldline/schemas';

/** How much of the first agent's instruction the request quotes: the full
 *  text is in the folded code. */
const FIRST_AGENT_PREVIEW_CHARS = 80;

/** The script a request for a script's `subagent` calls shows: its title, its
 *  source, and the calls it had issued when it asked. */
type ScriptRequestScript = NonNullable<AgentProposalRequest['script']>;

/**
 * Copy for the request a script's first `subagent` call opens, shared by
 * every host. It leads with what approving allows and the first agent; the
 * code is evidence, folded under "Show code", never the first thing shown.
 */
export const SCRIPT_REQUEST_COPY = Object.freeze({
  title: (script: ScriptRequestScript): string =>
    script.title === null
      ? 'Start agents for this script?'
      : `Start agents for "${script.title}"?`,
  grant:
    'Approving lets this script start agents until it ends. Their edits and commands follow your approval settings.',
  callsHeading: 'Calls so far',
  /** `Code (14 lines)`: the folded source's heading. */
  code: (script: ScriptRequestScript): string =>
    `Code (${formatResultCount(countLines(script.source), 'line')})`,
  showCode: (script: ScriptRequestScript): string =>
    `Show code (${formatResultCount(countLines(script.source), 'line')})`,
} as const);

/** `First agent: referee · GPT-6.1 Sol — "Review chapter 2 as a referee…"`:
 *  the agent the request is for, and its instruction's first line. */
export function scriptRequestFirstAgentLine(
  agent: string,
  modelLabel: string,
  instruction: string,
): string {
  const first = truncateSummary(
    instruction
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '',
    FIRST_AGENT_PREVIEW_CHARS,
  );
  const who = joinFacts([`First agent: ${agent}`, modelLabel]);
  return first.length > 0 ? `${who}${DETAIL_SEPARATOR}"${first}"` : who;
}

/** `read_file notes.tex`: one call the script issued before it asked. */
export function scriptRequestCallLine(
  call: ScriptRequestScript['calls'][number],
): string {
  return call.preview.length > 0
    ? `${call.toolName} ${call.preview}`
    : call.toolName;
}
