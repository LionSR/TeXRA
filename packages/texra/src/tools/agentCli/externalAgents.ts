/** The agent CLIs a task can run on in place of TeXRA's own agent, by the
 *  name their plugin registers (`Plugin.externalAgents`), each with the
 *  model a task takes when its launch names none. */
import { CLAUDE_AGENT_DEFAULT_MODEL } from './claudeAgent';
import { CODEX_DEFAULT_MODEL } from './codexConfig';

export const EXTERNAL_AGENT_MODELS: Readonly<Record<string, string>> =
  Object.freeze({
    claude_code: CLAUDE_AGENT_DEFAULT_MODEL,
    codex: CODEX_DEFAULT_MODEL,
    // The model the Antigravity CLI is set to.
    antigravity: 'google/antigravity',
  });
