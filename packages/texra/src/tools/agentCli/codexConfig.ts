import { Effect, Schema } from 'effect';

// Local imports - agent config
import { DEFAULT_AGENT_MODEL } from '@texra/shared/model/curatedModels';
import { isCodexModel, type ModelRef } from '@texra-ai/llm';
import {
  AgentCliEffortSchema,
  agentCliModelOptions,
  listedAgentCliModels,
  type AgentCliEffort,
  type AgentCliModelRule,
} from './agentCliModel';

// Type-only imports
import type { ModelReasoningEffort } from '@openai/codex-sdk';

/** Compile-time guard: every agent CLI effort is a level the Codex SDK takes. */
type _AssertTrue<T extends true> = T;
type _CodexEffortsAccepted = _AssertTrue<
  `${AgentCliEffort}` extends ModelReasoningEffort ? true : false
>;

/** Codex starts on the same subscription-eligible model as the launcher. */
export const CODEX_DEFAULT_MODEL: ModelRef = DEFAULT_AGENT_MODEL;

export const CODEX_MODEL_RULE: AgentCliModelRule = {
  tool: 'codex',
  defaultModel: CODEX_DEFAULT_MODEL,
  cli: 'Codex',
  eligible: isCodexModel,
  requirement: 'an OpenAI model served by the Codex backend',
};

/** The current models the `codex` tool's `model` input lists. */
export const CODEX_MODELS = listedAgentCliModels(CODEX_MODEL_RULE);

/** The models a person picks from for a Codex launch, each with its levels. */
export const codexModelOptions = Effect.sync(() =>
  agentCliModelOptions(CODEX_MODELS, (level) =>
    Schema.is(AgentCliEffortSchema)(level),
  ),
);
