/**
 * The model and effort an agent CLI (Claude Code, Codex) runs with.
 *
 * Both CLIs name their model the way every TeXRA setting does, as an llm-zoo
 * selection string (`provider/id[@effort]`), and both send the effort the one
 * reasoning policy chooses: the call's own level, else the model string's,
 * else the policy default, snapped to a level the model (and the route, when
 * it reports one) accepts.
 */
import { Effect, Result, Schema } from 'effect';

import {
  chooseReasoning,
  type ChooseReasoningOptions,
  MODEL_CONFIGS,
  type ModelConfig,
  type ModelRef,
  type ReasoningChoice,
  ReasoningEffort,
  reasoningOnRoute,
  type SelectedModel,
  selectModel,
} from '@texra-ai/llm';
import { ToolError } from '@texra-ai/worldline/plugins';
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

/** Which models an agent CLI accepts, for validation and its error message. */
export interface AgentCliModelRule {
  /** The CLI as the user knows it, e.g. `Claude Code`. */
  readonly cli: string;
  readonly eligible: (config: ModelConfig) => boolean;
  /** What an eligible model is, e.g. `a non-retired Anthropic model`. */
  readonly requirement: string;
}

/** The models `rule` accepts that are not deprecated, by reference, in
 *  registry order: what the CLI tool's `model` input lists. */
export const listedAgentCliModels = (
  rule: AgentCliModelRule,
): readonly ModelRef[] =>
  Object.freeze(
    Object.values(MODEL_CONFIGS)
      .filter((config) => rule.eligible(config) && config.deprecated !== true)
      .map((config) => config.ref),
  );

/** What a picker offers for a CLI's registry models, newest first: each
 *  model with the levels `takes` keeps of those its route accepts, and the
 *  level a launch that names none sends. */
export function agentCliModelOptions(
  models: readonly ModelRef[],
  takes: (config: ModelConfig, level: ReasoningEffort) => boolean,
): AgentModelOption[] {
  return models
    .map((ref) => MODEL_CONFIGS[ref])
    .toSorted((a, b) => modelReleaseDate(b).localeCompare(modelReleaseDate(a)))
    .flatMap((config) => {
      const levels = reasoningOnRoute(config).acceptedEfforts.filter((level) =>
        takes(config, level),
      );
      const choice = chooseReasoning(config, {}, { routeEfforts: levels });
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

interface AgentCliModel {
  readonly choice: ReasoningChoice;
  /** The level to send; `undefined` sends none (the model has no effort control). */
  readonly effort: AgentCliEffort | undefined;
}

/** The registry model a model string names, if the CLI can run it. */
export function selectAgentCliModel(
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
 * The effort to send for a selection: `effort` (the call's own level)
 * overrides the model string's, and `routeEfforts` are the levels the route
 * reports it accepts.
 */
export function agentCliReasoning(
  selection: SelectedModel,
  effort: AgentCliEffort | undefined,
  routeEfforts?: ChooseReasoningOptions['routeEfforts'],
): Effect.Effect<AgentCliModel, ToolError> {
  const request =
    effort === undefined ? selection.request : { ...selection.request, effort };
  return Effect.fromResult(
    chooseReasoning(selection.config, request, { routeEfforts }),
  ).pipe(
    Effect.mapError((error) => new ToolError(error.message, { cause: error })),
    Effect.map((choice) => {
      const sent = Schema.decodeUnknownResult(AgentCliEffortSchema)(
        choice.effort,
      );
      return {
        choice,
        effort: Result.getOrUndefined(sent),
      };
    }),
  );
}
