/**
 * Model access: which model, on which route, with which credential. A
 * binding reads the settings once (`modelSettings`), decides the route over
 * them (`routeDecision`), and makes that route a `Model` with the one
 * credential it bills (`binding`, `credentials`). Its failures are llm's
 * `ModelError` as raised, or `RouteUnavailable` when no route can carry the
 * call; a run records either as its verdict (`modelFailureOf`).
 *
 * Each binding reads the environment the layer is given anew (the project's
 * `.env` and a client's keys as the `ConfigProvider`, its proxy as
 * `ProjectEnvironment`), so a key that changed reaches the next binding.
 */
import { Clock, Context, Effect, Layer, type Scope } from 'effect';
import { HttpClient } from 'effect/http';
import type { CredentialRoute, ModelConfig, PlanRoute } from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { readModelSettings } from '@model/modelSettings';
import { Secrets } from '@platform/secrets';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { AppState } from '@shared/config/settings';
import type { ModelBackend } from '@shared/schemas';

import { bindRoute } from './binding';
import { PlanQuotas } from '@model/planQuotas';
import type { Binding } from '@texra-ai/llm/node';
import type { CallFailure } from '@common/errors/agentErrors';

/**
 * One bound model: llm's `Binding` and the facts
 * of the run the binding serves. Everything else a binding needs (its
 * credential, its reasoning choice, the toggles it was bound under) stays
 * inside model access.
 */
export interface BoundModel extends Binding {
  /** The run's model string (`provider/id[@effort][+mode]`), as its rows name it. */
  readonly modelId: string;
  /** The catalog entry the model string names, before any route's overlay:
   *  the id and list prices the usage log reports each call under. */
  readonly catalogEntry: ModelConfig;
  /** The backend its `run.config` records. */
  readonly backend: ModelBackend;
  /** The route decision this binding carries out. */
  readonly route: CredentialRoute;
  /** Automatic retries after a failed attempt, read with the binding. */
  readonly automaticRetries: number;
  /** Bound for a text-only run, with the model's whole output budget; a
   *  rebinding keeps it. */
  readonly textOnly: boolean;
  /** The signed-in account a subscription's session is pinned to. */
  readonly account?: string;
  /** The ChatGPT plan the subscription's token names; display-only. */
  readonly plan?: string;
  /** How long the agent itself lets a turn run, on a route where the agent
   *  keeps the deadline (llm's `agentTurnLimit`, decided at the bind). */
  readonly turnLimitMs?: number;
}

/**
 * When the turn that started at `startedAt` ends, on a route where the
 * agent keeps the deadline ({@link BoundModel.turnLimitMs}). A retry or a
 * restored turn uses the same start time, including time spent in tools.
 */
export function subscriptionDeadline(
  bound: Pick<BoundModel, 'turnLimitMs'>,
  startedAt: number | null,
): number | undefined {
  const limit = bound.turnLimitMs;
  return startedAt === null || limit === undefined
    ? undefined
    : startedAt + limit;
}

/** What a run asks to bind. */
export interface BindRequest {
  /** The run's model string; it also carries the effort, thinking and mode. */
  readonly modelId: string;
  /** A resumed run's backend, as its rows name it, wins over today's
   *  default route. Undefined for a call no row binds yet. */
  readonly backend: string | undefined;
  readonly textOnly: boolean;
  /** The temperature of a call that must not be sampled (a helper's
   *  one-shot text). A run names none: its model samples at its own. */
  readonly temperature?: number;
}

/** The settings one binding reads. */
const settingsOf = (config: WorkspaceRoots['config']) =>
  Effect.mapError(readModelSettings(config), RouteUnavailable.of);

/** Model access for one project's runs. */
export class ModelAccess extends Context.Service<
  ModelAccess,
  {
    /** Bind a model into the caller's scope. */
    readonly bind: (
      request: BindRequest,
    ) => Effect.Effect<BoundModel, CallFailure, Scope.Scope>;
    /** When `plan`, which a reply to `account` says ran out without saying
     *  until when, resets, in epoch milliseconds: asked of the plan's quota
     *  anew, the last of its used-up windows. Undefined when nothing states
     *  it. */
    readonly planResetAt: (
      plan: PlanRoute,
      account: string | undefined,
    ) => Effect.Effect<number | undefined>;
  }
>()('@texra-ai/worldline/ModelAccess') {
  /**
   * Model access over a session's `config`, the process's application state,
   * {@link Secrets} and subscription accounts, in `environment`, read at each
   * binding. Its requests' replies tell the process's {@link PlanQuotas} what
   * they say of a plan's quota.
   */
  static readonly layer = <R>(
    config: WorkspaceRoots['config'],
    environment: Effect.Effect<Context.Context<never>, Error, R>,
  ): Layer.Layer<
    ModelAccess,
    never,
    | HttpClient.HttpClient
    | AppState
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
    | R
  > =>
    Layer.effect(
      ModelAccess,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const readEnvironment = environment.pipe(
          Effect.mapError(RouteUnavailable.of),
          Effect.provideContext(yield* Effect.context<R>()),
        );
        const state = yield* AppState;
        const secrets = yield* Secrets;
        const accounts = yield* SubscriptionAccounts;
        const quotas = yield* PlanQuotas;
        const inProject = Effect.fnUntraced(function* <A, E, R>(
          effect: Effect.Effect<A, E, R>,
        ) {
          const variables = yield* readEnvironment;
          return yield* effect.pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.provideContext(variables),
            Effect.provideService(AppState, state),
            Effect.provideService(Secrets, secrets),
            Effect.provideService(SubscriptionAccounts, accounts),
            Effect.provideService(PlanQuotas, quotas),
          );
        });
        return {
          bind: (request) => inProject(bindRoute(request, settingsOf(config))),
          planResetAt: Effect.fn('ModelAccess.planResetAt')(
            function* (plan, account) {
              yield* quotas.invalidate;
              const usage = yield* quotas.read(plan, config, account);
              if (usage === undefined || 'unknown' in usage) return undefined;
              const now = yield* Clock.currentTimeMillis;
              const resets = usage.windows.flatMap(({ percentUsed, resetAt }) =>
                percentUsed >= 100 && resetAt !== undefined && resetAt > now
                  ? [resetAt]
                  : [],
              );
              return resets.length > 0 ? Math.max(...resets) : undefined;
            },
            (reading) =>
              Effect.catchTag(inProject(reading), 'RouteUnavailable', (error) =>
                Effect.as(
                  Effect.logWarning(
                    `The plan's reset time could not be read: ${error.message}`,
                  ),
                  undefined,
                ),
              ),
          ),
        };
      }),
    );
}
