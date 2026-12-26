/**
 * Which route serves a model: llm's pure `decideModelRoute` over the facts
 * one {@link ModelSettings} read holds, and a resumed run's backend, which
 * constrains the decision so a preference turned on since never changes
 * its billing. Also whether a model switch can take the run's route.
 */
import { Effect } from 'effect';

import {
  chooseReasoning,
  type CredentialRoute,
  decideModelRoute,
  type ModelConfig,
  PLAN_ROUTES,
  type ReasoningMode,
  selectModel,
} from '@texra-ai/llm';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { unknownModelSentence } from '@model/computeModelOptions';
import { type ModelSettings } from '@model/modelSettings';
import { isModelBackend, type ModelBackend } from '@shared/schemas';

/** What one route decision found: llm's route, which bills a credential,
 *  and the backend it serves the model from, the model's own provider. */
export interface RouteDecision {
  readonly route: CredentialRoute;
  readonly backend: ModelBackend;
}

/** What the decision is asked for besides the model. */
interface RouteAsk {
  /** A resumed run's backend, as its rows name it: the decision fails when
   *  this build has no such backend, or when today's route would serve the
   *  model from another one. */
  readonly backend: string | undefined;
  /** The reasoning mode the request asks for, if any. */
  readonly mode: ReasoningMode | undefined;
}

const unavailable = (message: string) => new RouteUnavailable({ message });

/**
 * Decide the route `config` binds under: llm's decision. A resumed
 * conversation's backend constrains the
 * facts: a subscription serves it only from its own provider. The routes
 * nothing can bind fail as the user's instruction: a model whose provider
 * is none of llm's backends has no key route either (`no-api-key`).
 */
export const decideRoute = Effect.fn('decideRoute')(function* (
  config: ModelConfig,
  settings: ModelSettings,
  ask: RouteAsk,
): Effect.fn.Return<RouteDecision, RouteUnavailable> {
  const host = settings.route;
  const { backend, mode } = ask;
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
    mode,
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
  return { route: decided, backend: served };
});

/**
 * Why `modelId` cannot carry a conversation on `backend` (undefined for one
 * that never bound), decided as the bind at the run's next model boundary
 * will decide it, as a sentence; null when it can. A model this build does
 * not register, a route that would serve it from another backend, or a
 * reasoning request the route cannot carry (`@none` on a model that always
 * thinks) is refused as it is asked, before that bind.
 */
export const acceptSwitch = Effect.fn('acceptSwitch')(
  function* (
    modelId: string,
    backend: string | undefined,
    settings: ModelSettings,
  ) {
    const selected = selectModel(modelId);
    if (!selected) return unknownModelSentence(modelId);
    const decision = yield* decideRoute(selected.config, settings, {
      backend,
      mode: selected.request.mode,
    });
    yield* Effect.fromResult(
      chooseReasoning(selected.config, selected.request, {
        userEffort: settings.reasoningLevels[selected.config.ref],
        route: decision.route,
      }),
    );
    return null;
  },
  Effect.catch((error): Effect.Effect<string | null> =>
    Effect.succeed(error.message),
  ),
);
