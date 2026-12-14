/**
 * Which route serves a model: llm's pure `decideModelRoute` over the facts
 * one {@link ModelSettings} read holds, and a resumed run's backend, which
 * constrains the decision so a preference turned on since never moves its
 * billing. Also whether a model switch can take the run's route, and the one
 * move onto the user's own credential a failed attempt offers.
 */
import { Context, Effect, Option, Schema } from 'effect';

import {
  decideModelRoute,
  type Model,
  type ModelConfig,
  type ModelOrigin,
  type ModelRoute,
  PLAN_ROUTES,
  type ReasoningMode,
  type SelectedModel,
} from '@texra-ai/llm';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { routeFactsFor, type ModelSettings } from '@model/modelSettings';
import { decideReasoning, servingBackend } from '@model/reasoningLevel';
import {
  ModelBackendSchema,
  type DeclinableUsageRoute,
  type ModelBackend,
} from '@shared/schemas';

/** Whether a stored backend name is one this build serves. */
const isModelBackend = Schema.is(ModelBackendSchema);

/** The canned model a package-validation build provides beneath the process
 *  layer, and whether a new run takes it. Absent, none does, and a run
 *  recorded on the validation route fails to bind. */
export class ValidationModel extends Context.Service<
  ValidationModel,
  {
    readonly enabled: Effect.Effect<boolean>;
    readonly bind: (config: ModelConfig) => {
      readonly model: Model;
      readonly origin: ModelOrigin;
    };
  }
>()('@texra-ai/worldline/ValidationModel') {}

/**
 * What one route decision found: the validation model on its own backend,
 * or llm's route (the unserved one fails in the decision) and the backend it
 * serves the model from.
 */
export type RouteDecision =
  | {
      readonly route: { readonly kind: 'validation' };
      readonly backend: 'validation';
    }
  | {
      readonly route: Exclude<ModelRoute, { kind: 'unserved' }>;
      readonly backend: Exclude<ModelBackend, 'validation'>;
    };

/** What the decision is asked for besides the model. */
interface RouteAsk {
  /** A resumed run's backend, as its rows name it: the decision fails when
   *  this build has no such backend, or when today's route would serve the
   *  model from another one. */
  readonly backend?: string;
  /** The routes the run declined (its rows record them). */
  readonly declinedRoutes: readonly DeclinableUsageRoute[];
  /** The provider reasoning mode the request asks for (OpenAI `pro`). */
  readonly mode?: ReasoningMode;
}

const unavailable = (message: string) => new RouteUnavailable({ message });

/**
 * Decide the route `config` binds under: the validation model when the build
 * provides it and turns it on (a resumed run: when its backend is that model),
 * else llm's decision. A resumed conversation's backend constrains the
 * facts: a subscription serves it only from its own provider. The routes
 * nothing can bind fail as the user's instruction.
 */
export const decideRoute = Effect.fn('decideRoute')(function* (
  config: ModelConfig,
  settings: ModelSettings,
  ask: RouteAsk,
): Effect.fn.Return<RouteDecision, RouteUnavailable> {
  const host = routeFactsFor(settings, ask.declinedRoutes);
  const { backend, mode } = ask;
  if (backend !== undefined && !isModelBackend(backend)) {
    return yield* unavailable(
      `This conversation ran on ${backend}, which this build no longer supports. Start a new chat.`,
    );
  }
  const canned = yield* Effect.serviceOption(ValidationModel);
  const validation =
    backend === undefined
      ? Option.isSome(canned) && (yield* canned.value.enabled)
      : backend === 'validation';
  if (validation) {
    return { route: { kind: 'validation' }, backend: 'validation' };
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
  if (decided.kind === 'unserved') {
    return yield* unavailable(
      `${config.label} ${decided.reason}. Choose another model.`,
    );
  }
  const served = servingBackend(config);
  if (served === undefined) {
    return yield* unavailable(`Unsupported model provider: ${config.provider}`);
  }
  if (backend !== undefined && served !== backend) {
    return yield* unavailable(
      'Cannot switch this conversation to a model with a different conversation format. Start a new chat to use that model.',
    );
  }
  return { route: decided, backend: served };
});

/**
 * Why `selected` cannot replace a run on `backend`, decided as the bind at
 * the run's next model boundary will decide it, as a sentence; null when it
 * can. A route that would serve the model from another backend, or a
 * reasoning request the route cannot carry (`@none` on a model that always
 * thinks), is refused here, not by that bind inside the loop.
 */
export const acceptSwitch = Effect.fn('acceptSwitch')(
  function* (
    selected: SelectedModel,
    backend: string,
    settings: ModelSettings,
    declinedRoutes: readonly DeclinableUsageRoute[],
  ) {
    const decision = yield* decideRoute(selected.config, settings, {
      backend,
      declinedRoutes,
      mode: selected.request.mode,
    });
    yield* Effect.fromResult(
      decideReasoning(
        selected.config,
        selected.request,
        settings.reasoningLevels[selected.config.ref],
        decision.route,
      ),
    );
    return null;
  },
  Effect.catch((error): Effect.Effect<string | null> =>
    Effect.succeed(error.message),
  ),
);
