/**
 * Model access: which model, on which route, with which credential. A
 * binding reads the settings once (`modelSettings`), decides the route over
 * them (`routeDecision`), and makes that route a `Model` with the one
 * credential it bills (`binding`, `credentials`). Its failures are llm's
 * `ModelError` as raised, or `RouteUnavailable` when no route can carry the
 * call; a run records either as its verdict (`modelFailureOf`).
 *
 * Built where a run's project environment is in force (its `.env` as the
 * `ConfigProvider`, its proxy as `ProjectEnvironment`): the layer captures
 * them, so every credential and every request of a binding follows the
 * project the run belongs to, whoever calls.
 */
import {
  Clock,
  ConfigProvider,
  Context,
  Effect,
  Layer,
  type Scope,
} from 'effect';
import { HttpClient } from 'effect/http';
import {
  type CredentialRoute,
  type ModelConfig,
  type PlanRoute,
  selectModel,
} from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

import { RouteUnavailable } from '@common/errors/agentErrors';
import { unknownModelSentence } from '@model/computeModelOptions';
import { readModelSettings } from '@model/modelSettings';
import { Secrets } from '@platform/secrets';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { AppState } from '@shared/config/settings';
import type { ModelBackend } from '@shared/schemas';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

import { bindRoute } from './binding';
import { acceptSwitch } from './routeDecision';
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
   *  default route. */
  readonly backend?: string;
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
    /** Why `modelId` cannot replace `current`'s model, as a sentence; null
     *  when it can. */
    readonly switchRejection: (
      modelId: string,
      current: BoundModel,
    ) => Effect.Effect<string | null, RouteUnavailable>;
    /** When `plan`, which a reply to `account` says ran out without saying
     *  until when, resets, in epoch milliseconds: asked of the plan's quota
     *  anew, the last of its used-up windows. Undefined when nothing states
     *  it. */
    readonly planResetAt: (
      plan: PlanRoute,
      account: string | undefined,
    ) => Effect.Effect<number | undefined>;
    /** Ends when the used-up quota of `plan` for `account` is back before
     *  its reset (`PlanQuotas.restored`). */
    readonly planRestored: (
      plan: PlanRoute,
      account: string | undefined,
    ) => Effect.Effect<void>;
  }
>()('@texra-ai/worldline/ModelAccess') {
  /**
   * Model access over a session's `config`, the process's application state,
   * {@link Secrets} and subscription accounts, for the project whose
   * environment is in force where the layer is built. Its requests' replies
   * tell the process's {@link PlanQuotas} what they say of a plan's quota.
   */
  static readonly layer = (
    config: WorkspaceRoots['config'],
  ): Layer.Layer<
    ModelAccess,
    never,
    | HttpClient.HttpClient
    | AppState
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
  > =>
    Layer.effect(
      ModelAccess,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const env = yield* ConfigProvider.ConfigProvider;
        const project = yield* ProjectEnvironment;
        const state = yield* AppState;
        const secrets = yield* Secrets;
        const accounts = yield* SubscriptionAccounts;
        const quotas = yield* PlanQuotas;
        const inProject = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.provideService(ConfigProvider.ConfigProvider, env),
            Effect.provideService(ProjectEnvironment, project),
            Effect.provideService(AppState, state),
            Effect.provideService(Secrets, secrets),
            Effect.provideService(SubscriptionAccounts, accounts),
            Effect.provideService(PlanQuotas, quotas),
          );
        return {
          bind: (request) => inProject(bindRoute(request, settingsOf(config))),
          switchRejection: (modelId, current) => {
            if (current.modelId === modelId) return Effect.succeed(null);
            const selected = selectModel(modelId);
            if (!selected) return Effect.succeed(unknownModelSentence(modelId));
            return inProject(
              Effect.flatMap(settingsOf(config), (settings) =>
                acceptSwitch(selected, current.backend, settings),
              ),
            );
          },
          planResetAt: Effect.fn('ModelAccess.planResetAt')(function* (
            plan,
            account,
          ) {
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
          }, inProject),
          planRestored: (plan, account) =>
            inProject(quotas.restored(plan, config, account)),
        };
      }),
    );
}
