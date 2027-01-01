/**
 * The model and effort an agent CLI (Claude Code, Codex) runs with: a
 * selection string (`provider/id[@effort]`) as every TeXRA setting names one.
 */
import { Effect, Result, Schema } from 'effect';

import {
  chooseReasoning,
  MODEL_CONFIGS,
  type ModelConfig,
  type ModelRef,
  ReasoningEffort,
  wireReasoning,
  selectModel,
} from '@texra-ai/llm';
import {
  optionalInput,
  ToolError,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import { byNewestRelease } from '@texra/model/modelReleaseDate';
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
    .toSorted(byNewestRelease)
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
) {
  const id = input.model ?? rule.defaultModel;
  const selection = selectModel(id);
  if (selection === undefined)
    return yield* new ToolError(
      `Unknown model "${id}" for ${rule.cli}: expected a model reference such as provider/id, optionally with @effort.`,
    );
  const { config, request } = selection;
  if (request.mode === 'persistent')
    return yield* new ToolError(
      `${rule.cli} cannot run in persistent mode. Start this model in TeXRA instead.`,
    );
  if (!rule.eligible(config))
    return yield* new ToolError(
      `${rule.cli} cannot run "${id}" (${config.label}): it needs ${rule.requirement}.`,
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
    /** The level to send, or none when the model has no effort control. */
    effort: Result.getOrUndefined(
      Schema.decodeUnknownResult(AgentCliEffortSchema)(choice.effort),
    ),
  };
});
