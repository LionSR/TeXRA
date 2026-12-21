import { Effect, Schema } from 'effect';

// Local imports - agent config
import { DEFAULT_AGENT_MODEL } from '@texra/model/curatedModels';
import { isCodexModel, type ModelRef } from '@texra-ai/llm';
import {
  AgentCliEffortSchema,
  agentCliModelOptions,
  agentCliReasoning,
  listedAgentCliModels,
  selectAgentCliModel,
  type AgentCliEffort,
  type AgentCliModelRule,
} from './agentCliModel';
import type { ToolError } from '@texra-ai/worldline/plugins';

// Type-only imports
import type { ModelReasoningEffort } from '@openai/codex-sdk';

/** Compile-time guard: every agent CLI effort is a level the Codex SDK takes. */
type _AssertTrue<T extends true> = T;
type _CodexEffortsAccepted = _AssertTrue<
  `${AgentCliEffort}` extends ModelReasoningEffort ? true : false
>;

const CODEX_MODEL_RULE: AgentCliModelRule = {
  cli: 'Codex',
  eligible: isCodexModel,
  requirement: 'an OpenAI model served by the Codex backend',
};

/** The current models the `codex` tool's `model` input lists. */
export const CODEX_MODELS = listedAgentCliModels(CODEX_MODEL_RULE);

/** Codex starts on the same subscription-eligible model as the launcher. */
export const CODEX_DEFAULT_MODEL: ModelRef = DEFAULT_AGENT_MODEL;

// ============================================================================
// Model and effort
// ============================================================================

/** What one Codex thread runs: the backend slug and the effort to send. */
interface CodexRun {
  /** The model's llm-zoo reference, the run's model label. */
  readonly ref: string;
  /** The Codex backend's model slug (`--model`). */
  readonly slug: string;
  readonly effort: AgentCliEffort | undefined;
  /** Why the effort differs from the one asked for, for the run's log. */
  readonly note: string | undefined;
}

/** The run a Codex call asks for: its own model and effort, else the
 *  defaults, through the reasoning policy. */
export const codexRun = Effect.fn('codexConfig.codexRun')(function* (input: {
  readonly model?: string | null;
  readonly effort?: AgentCliEffort | null;
}): Effect.fn.Return<CodexRun, ToolError> {
  const selection = yield* selectAgentCliModel(
    input.model ?? CODEX_DEFAULT_MODEL,
    CODEX_MODEL_RULE,
  );
  const { choice, effort } = yield* agentCliReasoning(
    selection,
    input.effort ?? undefined,
  );
  return {
    ref: selection.config.ref,
    slug: selection.config.id,
    effort,
    note: choice.note,
  };
});

/** The models a person picks from for a Codex launch, each with its levels. */
export const codexModelOptions = Effect.sync(() =>
  agentCliModelOptions(CODEX_MODELS, (level) =>
    Schema.is(AgentCliEffortSchema)(level),
  ),
);
