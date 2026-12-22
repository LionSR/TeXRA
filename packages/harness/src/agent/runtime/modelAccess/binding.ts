/**
 * A request's route, decided over one settings read and made into a
 * `BoundModel`:
 * a wire model `@texra-ai/llm` binds
 * with the route's one credential and the vendor knobs the settings hold.
 * Also the facts the run reads beside the `Model`: the config it runs and
 * bills with (the media its route carries included), and how each turn is
 * delivered.
 */

import { Effect, type Scope } from 'effect';
import {
  agentTurnLimit,
  chooseReasoning,
  type ModelConfig,
  type ReasoningRequest,
  selectModel,
} from '@texra-ai/llm';
import {
  bindModel as bindWireModel,
  SubscriptionAccounts,
} from '@texra-ai/llm/node';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { unknownModelSentence } from '@model/computeModelOptions';
import type { ModelSettings } from '@model/modelSettings';
import { runModelFetch } from '@platform/defaults/longRunningModelTransport';
import type { AppState } from '@shared/config/settings';
import type { Secrets } from '@platform/secrets';

import { routeCredential } from './credentials';
import { PlanQuotas } from '@model/planQuotas';
import type { CallFailure } from '@common/errors/agentErrors';
import { decideRoute, type RouteDecision } from './routeDecision';
import type { BindRequest, BoundModel } from './ModelAccess';
import type { HttpClient } from 'effect/http';

/**
 * The most output a tool-use turn asks for. Thinking counts toward it, so a
 * lower limit cuts a long turn short; some models take their whole window as
 * output, which would leave no room for the conversation.
 */
const TOOL_USE_MAX_OUTPUT_TOKENS = 128_000;

/** What a binding carries out: the request, as decided over one settings read. */
interface BindPlan {
  readonly request: BindRequest;
  /** The catalog entry the model string names. */
  readonly requested: ModelConfig;
  /** The effort, thinking and mode the model string asks for. */
  readonly ask: ReasoningRequest;
  readonly settings: ModelSettings;
  readonly decision: RouteDecision;
}

/**
 * The reasoning `plan`'s config asks for on its route, its substitution
 * logged. The model options decide it with the same inputs
 * (`routeReasoningOf`), so a picker shows what this sends.
 */
const reasoningOf = Effect.fn('binding.reasoning')(function* (plan: BindPlan) {
  const { requested } = plan;
  const choice = yield* Effect.fromResult(
    chooseReasoning(requested, plan.ask, {
      userEffort: plan.settings.reasoningLevels[requested.ref],
      route: plan.decision.route,
    }),
  ).pipe(Effect.mapError(RouteUnavailable.of));
  if (choice.note !== undefined) yield* Effect.logInfo(choice.note);
  return choice;
});

/** What every binding of `plan` shares. */
const commonOf = ({ request, requested, decision, settings }: BindPlan) => ({
  modelId: request.modelId,
  catalogEntry: requested,
  backend: decision.backend,
  automaticRetries: settings.automaticRetries,
  textOnly: request.textOnly,
});

/** Bind `request` into the caller's scope: decide its route over one read
 *  of `readSettings`, then make that route a model. */
export const bindRoute = Effect.fn('ModelAccess.bind')(function* (
  request: BindRequest,
  readSettings: Effect.Effect<
    ModelSettings,
    RouteUnavailable,
    AppState | Secrets | SubscriptionAccounts
  >,
): Effect.fn.Return<
  BoundModel,
  CallFailure,
  | Scope.Scope
  | HttpClient.HttpClient
  | AppState
  | Secrets
  | SubscriptionAccounts
  | PlanQuotas
> {
  const selected = selectModel(request.modelId);
  const requested = selected?.config;
  if (requested === undefined) {
    return yield* new RouteUnavailable({
      message: unknownModelSentence(request.modelId),
    });
  }
  const ask = selected?.request ?? {};
  const settings = yield* readSettings;
  const decision = yield* decideRoute(requested, settings, {
    ...request,
    mode: ask.mode,
  });
  const plan: BindPlan = {
    request,
    requested,
    ask,
    settings,
    decision,
  };
  const { route } = decision;
  const turnLimitMs = agentTurnLimit(ask, route);
  const credential = yield* routeCredential(route);
  const account = 'account' in credential ? credential.account : undefined;
  const reasoning = yield* reasoningOf(plan);
  const bound = yield* bindWireModel({
    model: requested,
    route,
    bearer: credential.bearer,
    // The app the process's accounts sign in as.
    client: (yield* SubscriptionAccounts).client,
    options: {
      maxOutputTokens: request.textOnly
        ? requested.maxOutputTokens
        : Math.min(requested.maxOutputTokens, TOOL_USE_MAX_OUTPUT_TOKENS),
      ...(request.temperature !== undefined && {
        temperature: request.temperature,
      }),
      reasoning,
      ...settings.wire,
      // A text-only binding gives up the persistent WebSocket where its
      // route takes background work. This decides nothing else: `packages/llm`
      // sends every turn of such a route as background work
      // (`backgroundCapable`), a tool-use turn included.
      background: request.textOnly,
      // A plan whose replies state its quota has each one recorded, for the
      // account that sent it.
      fetch: (yield* PlanQuotas).observing(
        route.plan,
        account,
        yield* runModelFetch,
      ),
    },
  });
  return {
    ...commonOf(plan),
    ...bound,
    route,
    ...(account !== undefined && { account }),
    ...('plan' in credential && credential.plan
      ? { plan: credential.plan }
      : {}),
    ...(turnLimitMs !== undefined && { turnLimitMs }),
  };
});
