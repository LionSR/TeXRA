/**
 * Which agents and models a step can offer for delegation. The step
 * records these with its other prompt sections. A launch checks that the
 * offered agent still loads at that revision and the model is available.
 */

// Third-party imports
import { Effect, Result, ScopedRef } from 'effect';

// Local imports
import { modelRefOf } from '@texra-ai/llm';
import type { StepTools } from '@agent/runtime/loop/step';
import type { RunToolCall } from '@agent/runtime/RunCall';
import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { withLogChannel } from '@logger/effectLog';
import { modelOptionsFor, type ModelVerdict } from '@model/computeModelOptions';
import { decideRunModel } from '@model/runModelDecision';
import { pluginAgentsOf } from './pluginAgents';
import {
  AGENT_TOOL_NAME,
  isModelOptionAvailable,
  ToolError,
  type DelegationTargets,
} from '@shared/schemas';

import type { ConfigProvider } from '@shared/config/settings';
import { errorResult } from '@tools/core/result';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { collapseWhitespace } from '@utils/text/stringUtils';

/** The models that can run now, in picker order. */
const availableModelNames = (options: readonly ModelVerdict[]): string[] =>
  options.flatMap((option) =>
    isModelOptionAvailable(option) ? [option.model] : [],
  );

/* -------------------------------------------------------------------------
 * Reading
 * ---------------------------------------------------------------------- */

/**
 * What the `subagent` tool can launch, or `undefined` when the step's tools
 * hold none: the agents of the installed plugins the step loaded (so they
 * come and go with the plugin's tools and programs in the same request)
 * and the models a child can run.
 */
export const readDelegationTargets = Effect.fn('readDelegationTargets')(
  function* (
    { registry }: Pick<StepTools, 'registry'>,
    installed: readonly LoadablePlugin[],
    config: ConfigProvider,
  ) {
    if (registry.get(AGENT_TOOL_NAME) === undefined) return undefined;
    const agents = (yield* pluginAgentsOf(installed)).entries.map((entry) => ({
      name: entry.name,
      revision: entry.revision,
      // One line per agent: a blank line in a description would otherwise
      // read as the end of the list.
      description: collapseWhitespace(entry.description || 'No description'),
      tools: [...(entry.tools ?? [])],
    }));
    const models = yield* modelOptionsFor(config).pipe(
      Effect.flatMap((options) => options.enabled),
      Effect.map(availableModelNames),
      // A failed read (an unreadable store, a host call that rejected) tells
      // the model the list is unknown rather than failing the step, and is
      // logged. `Effect.catch` recovers typed failures only: the finisher's
      // invariant is a programming error and fails the run as a defect.
      Effect.catch((error) =>
        Effect.logWarning(
          `Could not load the models available for delegation: ${toErrorMessage(error)}`,
        ).pipe(withLogChannel('DelegationTargets'), Effect.as(null)),
      ),
    );
    return { agents, models } satisfies DelegationTargets;
  },
);

/* -------------------------------------------------------------------------
 * Launch-time model choice
 * ---------------------------------------------------------------------- */

const NO_DELEGATION_MODELS_MESSAGE =
  'No models are currently available for delegation. Review or configure model access before delegating.';

/**
 * Decide which model a delegated run uses: an explicit override, else the
 * parent run's model, else the first model the user has access to — checked
 * against the live availability list so an unavailable choice fails here rather
 * than after launch. The parent's model is judged by its own route even when
 * the person has not enabled it (an embedder names its run's model): the
 * enabled list only supplies the default. A parent model that cannot run
 * falls back with the notice the caller shows.
 */
export const selectAvailableDelegationModel = Effect.fn(
  'selectAvailableDelegationModel',
)(function* (input: {
  readonly requestedModel?: string | null;
  readonly parentModel: string;
  /**
   * The configuration the availability read answers from: the calling run's
   * session's. Callers that reach this from outside their run — an
   * approved proposal, a script's per-call model routing — hand in
   * that of the session the delegation belongs to, so the answer does not
   * depend on which frame the fiber resumed in.
   */
  readonly config: ConfigProvider;
}) {
  // Availability belongs to the model; an `@effort` suffix does not change it.
  const options = yield* modelOptionsFor(input.config);
  const enabled = yield* options.enabled;
  const parent = input.parentModel.trim() || undefined;
  const parentOptions =
    parent === undefined ||
    enabled.some(({ model }) => model === modelRefOf(parent))
      ? []
      : yield* options.named([modelRefOf(parent)]);
  const availableModels = [
    ...new Set(
      availableModelNames([...enabled, ...parentOptions])
        .map((model) => model.trim())
        .filter(Boolean),
    ),
  ];
  if (availableModels.length === 0) {
    return yield* new ToolError(NO_DELEGATION_MODELS_MESSAGE);
  }

  const decision = decideRunModel(
    [
      { model: input.requestedModel, reason: 'explicit-override' },
      { model: input.parentModel, reason: 'parent-run' },
      { model: availableModels[0], reason: 'access-list-default' },
    ],
    (model) => availableModels.includes(modelRefOf(model)),
  );
  if (!decision) {
    return yield* new ToolError(NO_DELEGATION_MODELS_MESSAGE);
  }
  if (decision._tag === 'Unavailable') {
    return yield* new ToolError(
      `Model "${decision.model}" is not currently available for delegation. It must be enabled (at first, the \`curatedModels\` of the settings catalog) and have a key or sign-in. Available models: ${availableModels.join(', ')}.`,
    );
  }
  return decision;
});

/**
 * The model a child of `call` runs on: the one its call names, else the
 * calling run's, else the first available, checked against the models that
 * can run now. A model the call names that cannot is the call's error,
 * which a script may catch.
 */
export const childModel = Effect.fn('childModel')(function* (
  call: RunToolCall,
  requested: string | null | undefined,
) {
  const { run } = call;
  const selected = yield* Effect.result(
    selectAvailableDelegationModel({
      requestedModel: requested,
      parentModel: (yield* ScopedRef.get(run.model)).modelId,
      config: call.env.roots.config,
    }),
  );
  if (Result.isFailure(selected))
    return errorResult(toErrorMessage(selected.failure), {
      name: 'ModelUnavailable',
    });
  if (selected.success._tag === 'Fallback')
    yield* run.logger.warn(selected.success.notice);
  return selected.success.model;
});
