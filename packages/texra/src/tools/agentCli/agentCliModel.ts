/**
 * The model and effort an agent CLI (Claude Code, Codex) runs with.
 *
 * Both CLIs name their model the way every TeXRA setting does, as an llm-zoo
 * selection string (`provider/id[@effort]`), and both send the effort the one
 * reasoning policy chooses: the call's own level, else the model string's,
 * else the policy default, snapped to a level the model accepts.
 */
import { Effect, Result, Schema } from 'effect';

import {
  chooseReasoning,
  MODEL_CONFIGS,
  type ModelConfig,
  type ModelRef,
  type ReasoningChoice,
  ReasoningEffort,
  wireReasoning,
  type SelectedModel,
  selectModel,
} from '@texra-ai/llm';
import {
  optionalInput,
  ToolError,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import { modelReleaseDate } from '@texra/model/modelReleaseDate';
import type { AgentModelOption } from '@texra/shared/pickerOptions';

/**
 * An effort level either agent CLI takes. A level the model lacks is snapped
 * to the nearest one it has. `claudeAgent.ts` guards this against the
 * Claude SDK's `EffortLevel` and `codexConfig.ts` against the Codex SDK's
 * `ModelReasoningEffort`.
 */
export const AgentCliEffortSchema = Schema.Literals([
  ReasoningEffort.LOW,
  ReasoningEffort.MEDIUM,
  ReasoningEffort.HIGH,
  ReasoningEffort.XHIGH,
  ReasoningEffort.MAX,
]);
export type AgentCliEffort = typeof AgentCliEffortSchema.Type;

/** The `effort` input of an agent CLI's tool, as {@link agentCliRun} reads it. */
export const agentCliEffortInput = optionalInput(
  AgentCliEffortSchema,
  "Reasoning effort. Overrides the model's @effort suffix. Unsupported levels fall back to the nearest supported level.",
);

/** Which models an agent CLI accepts, for validation and its error message. */
export interface AgentCliModelRule {
  /** The CLI's tool, whose log channel hears of a snapped effort. */
  readonly tool: string;
  /** The model a call runs when it names none. */
  readonly defaultModel: ModelRef;
  /** The CLI as the user knows it, e.g. `Claude Code`. */
  readonly cli: string;
  readonly eligible: (config: ModelConfig) => boolean;
  /** What an eligible model is, e.g. `an Anthropic model`. */
  readonly requirement: string;
}

/** The models `rule` accepts, by reference, in
 *  registry order: what the CLI tool's `model` input lists. */
export const listedAgentCliModels = (
  rule: AgentCliModelRule,
): readonly ModelRef[] =>
  Object.freeze(
    Object.values(MODEL_CONFIGS)
      .filter(rule.eligible)
      .map((config) => config.ref),
  );

/** What a picker offers for a CLI's registry models, newest first: each
 *  model with the levels `takes` keeps of those it accepts, and the
 *  level a launch that names none sends. */
export function agentCliModelOptions(
  models: readonly ModelRef[],
  takes: (level: ReasoningEffort) => boolean,
): AgentModelOption[] {
  return Object.values(MODEL_CONFIGS)
    .filter((config) => models.includes(config.ref))
    .toSorted((a, b) => modelReleaseDate(b).localeCompare(modelReleaseDate(a)))
    .flatMap((config) => {
      const levels = wireReasoning(config).acceptedEfforts.filter(takes);
      const choice = chooseReasoning(config);
      if (Result.isFailure(choice)) return [];
      return {
        value: config.ref,
        label: config.label,
        efforts: levels.length
          ? { levels, sent: choice.success.effort ?? undefined }
          : undefined,
      };
    });
}

/** What one agent CLI turn runs with. */
interface AgentCliRun {
  readonly config: ModelConfig;
  readonly choice: ReasoningChoice;
  /** The level to send; `undefined` sends none (the model has no effort control). */
  readonly effort: AgentCliEffort | undefined;
}

/** The registry model a model string names, if the CLI can run it. */
function selectAgentCliModel(
  id: string,
  rule: AgentCliModelRule,
): Effect.Effect<SelectedModel, ToolError> {
  const selection = selectModel(id);
  if (selection === undefined)
    return Effect.fail(
      new ToolError(
        `Unknown model "${id}" for ${rule.cli}: expected a model reference such as provider/id, optionally with @effort.`,
      ),
    );
  if (selection.request.mode === 'persistent')
    return Effect.fail(
      new ToolError(
        `${rule.cli} cannot run in persistent mode. Start this model in TeXRA instead.`,
      ),
    );
  if (!rule.eligible(selection.config))
    return Effect.fail(
      new ToolError(
        `${rule.cli} cannot run "${id}" (${selection.config.label}): it needs ${rule.requirement}.`,
      ),
    );
  return Effect.succeed(selection);
}

/**
 * What a call asks `rule`'s CLI to run: its model string, else the default,
 * at its own effort, else the model string's. Logs why an effort was snapped,
 * and fails for a model the CLI cannot run.
 */
export const agentCliRun = Effect.fn('agentCliModel.agentCliRun')(function* (
  input: {
    readonly model?: string | null;
    readonly effort?: AgentCliEffort | null;
  },
  rule: AgentCliModelRule,
): Effect.fn.Return<AgentCliRun, ToolError> {
  const { config, request } = yield* selectAgentCliModel(
    input.model ?? rule.defaultModel,
    rule,
  );
  const choice = yield* Effect.fromResult(
    chooseReasoning(
      config,
      input.effort == null ? request : { ...request, effort: input.effort },
    ),
  ).pipe(
    Effect.mapError((error) => new ToolError(error.message, { cause: error })),
  );
  if (choice.note)
    yield* Effect.logInfo(choice.note).pipe(withLogChannel(rule.tool));
  return {
    config,
    choice,
    effort: Result.getOrUndefined(
      Schema.decodeUnknownResult(AgentCliEffortSchema)(choice.effort),
    ),
  };
});
