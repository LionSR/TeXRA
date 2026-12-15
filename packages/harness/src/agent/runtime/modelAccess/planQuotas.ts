/**
 * What the process knows of each subscription plan's quota: the one owner
 * of every read of it, for the runs (the `resources` tool) and the hosts'
 * usage meters alike. Where a plan states its quota is llm's fact
 * (`PLAN_QUOTA_SOURCES`). A plan with a quota endpoint is asked there with
 * its key, on its region's platform, the answer kept 30 seconds and one
 * request shared by the readers that ask meanwhile. A plan whose replies
 * state their quota windows in their headers has them handed here as each
 * reply arrives ({@link PlanQuotasShape.observing}), so what is known is
 * the last reply's word for each account and when it came. Before a ChatGPT
 * account's first reply, the Codex CLI on this machine is asked for its own
 * account's limits; its answer counts when it is signed in to that account.
 */
import {
  Cache,
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Number as Num,
  Option,
  Schema,
  Stream,
  Struct,
} from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { HttpClientError } from 'effect/http';
import type { HttpClient } from 'effect/http';
import {
  apiKey,
  isAuthFailureStatus,
  PLAN_ROUTES,
  type PlanRoute,
} from '@texra-ai/llm';
import {
  type EndpointPlanRoute,
  fetchPlanUsage,
  PLAN_QUOTA_SOURCES,
  type PlanUsageWindow,
  type ProviderRegion,
  replyPlanUsage,
  type ReplyPlanRoute,
  type SubscriptionSessionStatus,
  SubscriptionAccounts,
  type ClientIdentity,
} from '@texra-ai/llm/node';

import { logFailure } from '@logger/effectLog';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import {
  Settings,
  type SettingsStores,
  type StateReadFailed,
} from '@shared/config/settings';
import type { PlanQuotaFailure } from '@shared/model/planQuota';
import { providerRegionSetting } from '@shared/state/providerSettings';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { CommandDirs, whichOnExtendedPath } from '@utils/system/platformPaths';

const CHANNEL = 'PlanQuotas';

/** How long an endpoint's answer serves before the next read asks again. */
const ENDPOINT_TTL = Duration.seconds(30);

/**
 * What is known of one plan's quota now. `at` is when it was learned, in
 * epoch milliseconds: an endpoint's answer when it came, a reply's when it
 * arrived, which may be long ago when no request was made since.
 */
export type PlanQuota =
  /** The plan's quota endpoint answered. */
  | {
      readonly state: 'read';
      readonly at: number;
      /** The plan's tier as the provider names it, when it says. */
      readonly planName?: string;
      readonly windows: readonly PlanUsageWindow[];
    }
  /** The plan's quota endpoint gave no windows. */
  | {
      readonly state: 'failed';
      readonly at: number;
      readonly reason: PlanQuotaFailure;
    }
  /** A reply on the plan stated its windows. */
  | {
      readonly state: 'observed';
      readonly at: number;
      readonly windows: readonly PlanUsageWindow[];
    }
  /** The plan's replies state its quota, and none has in this process. */
  | { readonly state: 'unobserved' }
  /** Nothing this process reads states the plan's quota. */
  | { readonly state: 'unread' };

/** One cached endpoint answer: the plan and the platform its key is for. */
interface EndpointKey {
  readonly route: EndpointPlanRoute;
  readonly region: ProviderRegion;
}

/** The platform `route`'s key belongs to: its provider's region toggle, or
 *  `international` for a provider with one platform. */
const planRegion = (
  route: EndpointPlanRoute,
  stores: SettingsStores,
): Effect.Effect<ProviderRegion, StateReadFailed> => {
  const row = providerRegionSetting(PLAN_ROUTES[route].provider);
  return row === undefined
    ? Effect.succeed('international')
    : Effect.map(Settings.get(stores, row), (china) =>
        china ? 'china' : 'international',
      );
};

/** The process's plan quotas. */
export interface PlanQuotasShape {
  /** What is known of `route`'s quota now, asked of its endpoint with the
   *  key and settings `stores` hold when the cached answer has expired. A
   *  failure is the answer's `failed` state, logged here, never the
   *  read's. For a ChatGPT subscription use the active account's last
   *  reply, then the local Codex CLI if it identifies the same account. */
  readonly read: (
    route: PlanRoute,
    stores: SettingsStores,
  ) => Effect.Effect<
    PlanQuota,
    never,
    HttpClient.HttpClient | Secrets | SubscriptionAccounts
  >;
  /** Known usage for each saved account, from one account list per
   *  plan that reports usage in replies. */
  readonly accounts: Effect.Effect<
    readonly {
      readonly plan: ReplyPlanRoute;
      readonly account: string;
      readonly at: number;
      readonly windows: readonly PlanUsageWindow[];
    }[],
    never,
    SubscriptionAccounts
  >;
  /** Drop `route`'s cached and in-flight answers (every plan's when
   *  omitted), so the next read asks: after its key or account changed, or
   *  a person's refresh. A reader already waiting still gets its answer,
   *  which is not cached. */
  readonly invalidate: (route?: PlanRoute) => Effect.Effect<void>;
  /** `fetch` for requests billed to `plan` through `account`, the session
   *  account a binding is pinned to: when the plan's replies state its
   *  quota, each reply's word is recorded for that account as it arrives;
   *  otherwise `fetch` itself. */
  readonly observing: (
    plan: PlanRoute | null,
    account: string | undefined,
    fetch: typeof globalThis.fetch,
  ) => typeof globalThis.fetch;
}

/** The process's plan quotas ({@link PlanQuotasShape}). */
export class PlanQuotas extends Context.Service<PlanQuotas, PlanQuotasShape>()(
  '@texra-ai/worldline/PlanQuotas',
) {
  static readonly layer: Layer.Layer<PlanQuotas, never, ChildProcessSpawner> =
    Layer.effect(
      PlanQuotas,
      Effect.gen(function* () {
        const clock = yield* Clock.Clock;
        const spawner = yield* ChildProcessSpawner;
        const dirs = yield* CommandDirs;
        // Codex is told the app the accounts sign in as.
        const codex = yield* Cache.makeWith(
          () =>
            SubscriptionAccounts.use(({ client }) =>
              askCodex(spawner, dirs(), client),
            ),
          {
            capacity: 1,
            timeToLive: () => CODEX_TTL,
            requireServicesAt: 'lookup',
          },
        );
        // By plan, then account.
        const observed = new Map<
          string,
          { readonly at: number; readonly windows: readonly PlanUsageWindow[] }
        >();
        const observedKey = (plan: ReplyPlanRoute, account: string) =>
          `${plan}\0${account}`;
        const cache = yield* Cache.makeWith(
          (key: EndpointKey) => askEndpoint(key),
          {
            capacity: 16,
            timeToLive: () => ENDPOINT_TTL,
            requireServicesAt: 'lookup',
          },
        );
        const replies = Effect.fnUntraced(function* (
          plan: ReplyPlanRoute,
          select: (
            status: SubscriptionSessionStatus,
          ) => SubscriptionSessionStatus['accounts'],
        ) {
          const status = yield* readSubscriptionStatus(
            yield* SubscriptionAccounts,
            plan,
          );
          if (!status) return [];
          const accounts = select(status);
          const needsReading = accounts.some(
            ({ signedIn, key }) =>
              signedIn && !observed.has(observedKey(plan, key)),
          );
          const asked = needsReading
            ? yield* Cache.get(codex, 'codex')
            : undefined;
          // Token sharing may omit the workspace id. An email then identifies
          // an account only if it is unique across the full list, including
          // inactive accounts. An explicit workspace id always takes priority.
          const byEmail = asked?.email
            ? status.accounts.filter(
                ({ email }) => email?.trim().toLowerCase() === asked.email,
              )
            : [];
          return accounts.flatMap(({ key, signedIn, accountId }) => {
            const seen = observed.get(observedKey(plan, key));
            if (seen) return [{ plan, account: key, ...seen }];
            if (!asked || !signedIn) return [];
            const matches =
              accountId !== undefined
                ? accountId === asked.accountId
                : byEmail.length === 1 && byEmail[0].key === key;
            return matches
              ? [{ plan, account: key, at: asked.at, windows: asked.windows }]
              : [];
          });
        });
        const read: PlanQuotasShape['read'] = (route, stores) => {
          if (isEndpointPlan(route))
            return planRegion(route, stores).pipe(
              Effect.matchCauseEffect({
                onFailure: (cause) =>
                  failed(route, 'request_failed', Cause.squash(cause)),
                onSuccess: (region) => Cache.get(cache, { route, region }),
              }),
            );
          if (!isReplyPlan(route)) return Effect.succeed({ state: 'unread' });
          return Effect.map(
            replies(route, ({ active }) => (active ? [active] : [])),
            ([usage]): PlanQuota =>
              usage
                ? { state: 'observed', at: usage.at, windows: usage.windows }
                : { state: 'unobserved' },
          );
        };
        const invalidateCodex = Cache.invalidateAll(codex);
        return PlanQuotas.of({
          read,
          accounts: Effect.forEach(
            Struct.keys(PLAN_QUOTA_SOURCES).filter(isReplyPlan),
            (plan) => replies(plan, ({ accounts }) => accounts),
          ).pipe(Effect.map((plans) => plans.flat())),
          invalidate: Effect.fn('PlanQuotas.invalidate')(function* (route) {
            if (route === undefined || isReplyPlan(route))
              yield* invalidateCodex;
            for (const key of [...(yield* Cache.keys(cache))])
              if (route === undefined || key.route === route)
                yield* Cache.invalidate(cache, key);
          }),
          observing: (plan, account, fetch) => {
            if (plan === null || account === undefined || !isReplyPlan(plan))
              return fetch;
            const key = observedKey(plan, account);
            return async (input, init) => {
              const response = await fetch(input, init);
              const at = clock.currentTimeMillisUnsafe();
              const usage = replyPlanUsage(plan, response.headers, at);
              if (usage !== null)
                observed.set(key, { at, windows: usage.windows });
              return response;
            };
          },
        });
      }),
    );
}

/** How long the Codex CLI's answer serves before it is asked again. */
const CODEX_TTL = Duration.seconds(60);

const CodexWindow = Schema.NullOr(
  Schema.Struct({
    usedPercent: Schema.Finite,
    windowDurationMins: Schema.optional(Schema.NullOr(Schema.Finite)),
    /** Epoch seconds. */
    resetsAt: Schema.optional(Schema.NullOr(Schema.Finite)),
  }),
);

/** The two reads can finish in either order. Errors have no result. */
const decodeCodexReply = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        id: Schema.Literal(2),
        result: Schema.optional(
          Schema.Struct({
            accountId: Schema.optional(Schema.NullOr(Schema.String)),
            rateLimits: Schema.Struct({
              primary: Schema.optional(CodexWindow),
              secondary: Schema.optional(CodexWindow),
            }),
          }),
        ),
      }),
      Schema.Struct({
        id: Schema.Literal(3),
        result: Schema.optional(
          Schema.Struct({
            account: Schema.NullOr(
              Schema.Struct({
                email: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
          }),
        ),
      }),
    ]),
  ),
);

const codexRequests = (client: ClientIdentity) =>
  [
    {
      id: 1,
      method: 'initialize',
      params: {
        clientInfo: { name: client.id, title: client.name, version: '1' },
      },
    },
    { method: 'initialized', params: {} },
    { id: 2, method: 'account/rateLimits/read' },
    { id: 3, method: 'account/read', params: { refreshToken: false } },
  ]
    .map((message) => `${JSON.stringify(message)}\n`)
    .join('');

/**
 * The ChatGPT plan's windows as the Codex CLI installed on this machine
 * reads them for the account it is signed in to (`codex app-server`,
 * `account/rateLimits/read`), with that account's id and email. Codex makes the
 * request with its own sign-in; nothing of the app's but its name is sent. Undefined when
 * there is no `codex` to run, it is signed out, or it does not answer in
 * time: the plan then stays unobserved until a reply arrives.
 *
 * The binary is looked up on the search path with the app's directories
 * (`appDirs`), where the other commands are: a desktop app started from the
 * dock has a search path without the folders a CLI is installed to. Only a
 * real executable can be spawned, so on Windows an npm shim is no find.
 */
const askCodex = (
  spawner: ChildProcessSpawner['Service'],
  appDirs: readonly string[],
  client: ClientIdentity,
) =>
  Effect.gen(function* () {
    const binary = whichOnExtendedPath('codex', appDirs, { pathExt: '.EXE' });
    if (binary === null) return undefined;
    const handle = yield* spawner.spawn(
      ChildProcess.make(binary, ['app-server'], {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'ignore',
      }),
    );
    // Stdin stays open: the server exits when it closes.
    yield* Stream.make(codexRequests(client)).pipe(
      Stream.concat(Stream.never),
      Stream.encodeText,
      Stream.run(handle.stdin),
      Effect.forkScoped,
    );
    const answers = yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.map((line) => decodeCodexReply(line)),
      Stream.filter(Option.isSome),
      Stream.map((reply) => reply.value),
      Stream.take(2),
      Stream.runCollect,
    );
    const result = answers.find((answer) => answer.id === 2)?.result;
    if (!result) return undefined;
    const email = answers
      .find((answer) => answer.id === 3)
      ?.result?.account?.email?.trim()
      .toLowerCase();
    const { accountId, rateLimits } = result;
    const windows = (['primary', 'secondary'] as const).flatMap(
      (name): PlanUsageWindow[] => {
        const window = rateLimits[name];
        return window == null
          ? []
          : [
              {
                name,
                percentUsed: Num.clamp(window.usedPercent, {
                  minimum: 0,
                  maximum: 100,
                }),
                ...(window.resetsAt != null &&
                  window.resetsAt >= 0 && {
                    resetAt: Math.trunc(window.resetsAt * 1000),
                  }),
                ...(window.windowDurationMins != null && {
                  windowMinutes: window.windowDurationMins,
                }),
              },
            ];
      },
    );
    return windows.length
      ? { accountId, email, at: yield* Clock.currentTimeMillis, windows }
      : undefined;
  }).pipe(
    Effect.scoped,
    Effect.timeoutOption('15 seconds'),
    Effect.map(Option.getOrUndefined),
    // No Codex CLI, or one that cannot start, is an ordinary machine.
    Effect.catch((error) =>
      Effect.as(
        Effect.logDebug(`Codex was not asked for its limits: ${error.message}`),
        undefined,
      ),
    ),
  );

const isEndpointPlan = (route: PlanRoute): route is EndpointPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'endpoint';

const isReplyPlan = (route: PlanRoute): route is ReplyPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'reply';

/** A failed endpoint read's answer, its cause logged once here. An
 *  `HttpClientError` carries its request, the plan's key in its headers, so
 *  only its reason is logged. */
const failed = (route: PlanRoute, reason: PlanQuotaFailure, error: unknown) =>
  Effect.gen(function* () {
    const http = HttpClientError.isHttpClientError(error)
      ? error.reason
      : undefined;
    yield* logFailure(
      CHANNEL,
      `The ${route} quota read failed: ${http === undefined ? toErrorMessage(error) : http._tag}`,
    )(
      http === undefined
        ? error
        : {
            reason: http._tag,
            status:
              http._tag === 'StatusCodeError'
                ? http.response.status
                : undefined,
          },
    );
    return {
      state: 'failed',
      at: yield* Clock.currentTimeMillis,
      reason,
    } satisfies PlanQuota;
  });

/** Ask a coding plan's endpoint with the key `Secrets` holds. */
const askEndpoint = ({
  route,
  region,
}: EndpointKey): Effect.Effect<
  PlanQuota,
  never,
  HttpClient.HttpClient | Secrets
> =>
  Effect.flatMap(Secrets, (secrets) =>
    apiKey(secrets, PLAN_ROUTES[route].provider),
  ).pipe(
    Effect.flatMap(({ value }) =>
      value === undefined
        ? Effect.succeed(null)
        : fetchPlanUsage(route, region, value),
    ),
    Effect.flatMap(
      Effect.fnUntraced(function* (usage) {
        const at = yield* Clock.currentTimeMillis;
        if (usage === null)
          return {
            state: 'failed',
            at,
            reason: 'missing_credentials',
          } satisfies PlanQuota;
        if (usage.windows.length === 0)
          return yield* failed(
            route,
            'malformed_response',
            new Error('The answer named no usage window.'),
          );
        return {
          state: 'read',
          at,
          ...(usage.planName !== undefined && { planName: usage.planName }),
          windows: usage.windows,
        } satisfies PlanQuota;
      }),
    ),
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);
      const http = HttpClientError.isHttpClientError(error)
        ? error.reason
        : undefined;
      return failed(
        route,
        isAuthFailureStatus(
          http?._tag === 'StatusCodeError' ? http.response.status : undefined,
        )
          ? 'invalid_credentials'
          : http?._tag === 'DecodeError' && http.cause instanceof SyntaxError
            ? 'malformed_response'
            : 'request_failed',
        error,
      );
    }),
  );
