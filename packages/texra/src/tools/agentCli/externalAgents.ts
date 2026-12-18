// Local imports - coding agents
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  antigravityModelOptions,
} from './antigravity';
import {
  CLAUDE_AGENT_DEFAULT_MODEL,
  claudeAgentModelOptions,
} from './claudeAgent';
import { CODEX_DEFAULT_MODEL, codexModelOptions } from './codexConfig';

/**
 * The coding agents a task can run on, by registered name: the model a
 * launch that names none runs, and the models a person picks from, read from
 * the CLI only when they choose that agent.
 */
export const CODING_AGENTS = Object.freeze({
  claude_code: Object.freeze({
    defaultModel: CLAUDE_AGENT_DEFAULT_MODEL,
    listModels: claudeAgentModelOptions,
  }),
  codex: Object.freeze({
    defaultModel: CODEX_DEFAULT_MODEL,
    listModels: codexModelOptions(),
  }),
  antigravity: Object.freeze({
    defaultModel: ANTIGRAVITY_DEFAULT_MODEL,
    listModels: antigravityModelOptions(),
  }),
});

/** The coding agent registered as `name`, if there is one. */
export const codingAgent = (
  name: string,
): (typeof CODING_AGENTS)[keyof typeof CODING_AGENTS] | undefined =>
  Object.hasOwn(CODING_AGENTS, name)
    ? CODING_AGENTS[name as keyof typeof CODING_AGENTS]
    : undefined;
