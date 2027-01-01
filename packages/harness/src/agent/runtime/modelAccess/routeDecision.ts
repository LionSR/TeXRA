/**
 * Which route serves a model: llm's pure `decideModelRoute` over the facts one
 * {@link ModelSettings} read holds, constrained by a resumed run's backend, so
 * a preference turned on since never changes its billing.
 */
import { Effect } from 'effect';

import {
  chooseReasoning,
  type CredentialRoute,
  decideModelRoute,
  PLAN_ROUTES,
  type SelectedModel,
  selectModel,
} from '@texra-ai/llm';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { unknownModelSentence } from '@model/computeModelOptions';
import { type ModelSettings } from '@model/modelSettings';
import { isModelBackend, type ModelBackend } from '@shared/schemas';

/** What one route decision found. */
export interface RouteDecision {
  readonly selected: SelectedModel;
  readonly route: CredentialRoute;
  readonly backend: ModelBackend;
}

const unavailable = (message: string) => new RouteUnavailable({ message });

/**
 * Decide the route the model string `modelId` binds under. A resumed
 * conversation's `backend` constrains the facts: a subscription serves it only
 * from its own provider, and the decision fails when this build has no such
 * backend or today's route would serve the model from another one.
 */
export const decideRoute = Effect.fn('decideRoute')(function* (
  modelId: string,
  settings: ModelSettings,
  backend: string | undefined,
): Effect.fn.Return<RouteDecision, RouteUnavailable> {
  const selected = selectModel(modelId);
  if (selected === undefined)
    return yield* unavailable(unknownModelSentence(modelId));
  const { config } = selected;
  const host = settings.route;
  if (backend !== undefined && !isModelBackend(backend)) {
    return yield* unavailable(
      `This conversation ran on ${backend}, which this build no longer supports. Start a new chat.`,
    );
  }
  const decided = decideModelRoute(config, {
    ...host,
    plans:
      backend === undefined
        ? host.plans
        : host.plans.filter(
            (plan) =>
              PLAN_ROUTES[plan].credential === 'key' ||
              PLAN_ROUTES[plan].provider === backend,
          ),
    mode: selected.request.mode,
  });
  const served = config.provider;
  if (decided.kind === 'no-api-key' || !isModelBackend(served)) {
    return yield* unavailable(`Unsupported model provider: ${served}`);
  }
  if (backend !== undefined && served !== backend) {
    return yield* unavailable(
      'Cannot switch this conversation to a model with a different conversation format. Start a new chat to use that model.',
    );
  }
  return { selected, route: decided, backend: served };
});

/** The reasoning `decision`'s model asks for on its route. */
export const decideReasoning = (
  { selected, route }: RouteDecision,
  settings: ModelSettings,
) =>
  Effect.fromResult(
    chooseReasoning(selected.config, selected.request, {
      userEffort: settings.reasoningLevels[selected.config.ref],
      route,
    }),
  ).pipe(Effect.mapError(RouteUnavailable.of));

/**
 * Why `modelId` cannot carry a conversation on `backend` (undefined for one
 * that never bound), decided as the run's next bind will decide it; null when
 * it can.
 */
export const acceptSwitch = Effect.fn('acceptSwitch')(
  function* (
    modelId: string,
    backend: string | undefined,
    settings: ModelSettings,
  ) {
    const decision = yield* decideRoute(modelId, settings, backend);
    yield* decideReasoning(decision, settings);
    return null;
  },
  Effect.catch((error): Effect.Effect<string | null> =>
    Effect.succeed(error.message),
  ),
);
