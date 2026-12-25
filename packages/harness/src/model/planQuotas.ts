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
 * The same ask, kept a minute, answers for the Codex agent's own account
 * ({@link PlanQuotasShape.codexCli}). A quota belongs to an account, not to
 * whoever read it: an account a plan and the Codex CLI both sign in to has
 * one reading, the latest of its replies' and the CLI's.
 */
import {
  Cache,
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  PubSub,
  type Redacted,
  Struct,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { HttpClientError } from 'effect/http';
import type { HttpClient } from 'effect/http';
import {
  apiKey,
  isAuthFailureStatus,
  PLAN_ROUTES,
  type PlanRoute,
  type PlanUsageWindow,
} from '@texra-ai/llm';
import {
  type EndpointPlanRoute,
  fetchPlanUsage,
  PLAN_QUOTA_SOURCES,
  type ProviderRegion,
  replyPlanUsage,
  type ReplyPlanRoute,
  type SubscriptionAccountStatus,
  type SubscriptionSessionStatus,
  SubscriptionAccounts,
  type ClientIdentity,
  codexCliPlanUsage,
} from '@texra-ai/llm/node';

import { logFailure } from '@logger/effectLog';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import { Settings, type ConfigProvider } from '@shared/config/settings';
import type {
  KnownPlanUsage,
  PlanReading,
  PlanUsage,
} from '@shared/model/planUsage';
import { providerRegionSetting } from '@shared/state/providerSettings';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { CommandDirs, whichOnExtendedPath } from '@utils/system/platformPaths';

const CHANNEL = 'PlanQuotas';

/** How long an endpoint's answer serves before the next read asks again. */
const ENDPOINT_TTL = Duration.seconds(30);

/** The plan a Codex CLI's account is on. */
const CODEX_PLAN = 'chatgpt-subscription' satisfies ReplyPlanRoute;

/** What one cached endpoint answer is for: the plan, its platform, and the
 *  key asked with. Projects can hold different keys, and a new one is
 *  another account's. */
interface EndpointKey {
  readonly route: EndpointPlanRoute;
  readonly region: ProviderRegion;
  readonly key: Redacted.Redacted;
}

/** The platform `route`'s key belongs to: its provider's region toggle, or
 *  `international` for a provider with one platform. */
const planRegion = (
  route: EndpointPlanRoute,
  config: ConfigProvider,
): ProviderRegion => {
  const row = providerRegionSetting(PLAN_ROUTES[route].provider);
  return row !== undefined && Settings.get(config, row)
    ? 'china'
    : 'international';
};

/** The process's plan quotas. */
export interface PlanQuotasShape {
  /** What is known of `route`'s quota now, asked of its endpoint with the
   *  key and the settings `config` holds when the cached answer has expired;
   *  undefined for a plan that states no quota, and for one with no key to
   *  ask with. A failure is the answer's `unknown`, logged here, never the
   *  read's. A ChatGPT subscription's is the last reply of `account`, the
   *  active one when omitted, then the local Codex CLI's word if it
   *  identifies the same account. */
  readonly read: (
    route: PlanRoute,
    config: ConfigProvider,
    account?: string,
  ) => Effect.Effect<
    PlanUsage | undefined,
    never,
    HttpClient.HttpClient | Secrets | SubscriptionAccounts
  >;
  /** Known usage for each saved account, from one account list per
   *  plan that reports usage in replies. */
  readonly accounts: Effect.Effect<
    readonly { readonly account: string; readonly usage: KnownPlanUsage }[],
    never,
    SubscriptionAccounts
  >;
  /** The limits of the account the Codex CLI at `binary` is signed in to,
   *  as it answered within the last minute, with when; readers that ask
   *  meanwhile share one answer. When that is the account a plan bills now,
   *  `plan` names the plan and the reading is the account's latest, a later
   *  reply's included: the two draw on one quota. Undefined when the CLI is
   *  signed out, names no window, cannot start or does not answer in
   *  time. */
  readonly codexCli: (
    binary: string,
  ) => Effect.Effect<
    (PlanReading & { readonly plan?: ReplyPlanRoute }) | undefined,
    never,
    SubscriptionAccounts
  >;
  /** Ends once a quota this process has seen used up is back before its
   *  stated reset: each window that was used up is at most
   *  {@link RECOVERED_PERCENT} used in a later reading of the same account.
   *  It asks once when it starts and then again only when something else has
   *  learned of the plan, so it never polls; it does not end for a quota it
   *  never saw used up. */
  readonly restored: (
    route: PlanRoute,
    config: ConfigProvider,
    account?: string,
  ) => Effect.Effect<
    void,
    never,
    HttpClient.HttpClient | Secrets | SubscriptionAccounts
  >;
  /** Drop every cached and in-flight answer, so the next read asks: a
   *  person's refresh. A reader already waiting still gets its answer,
   *  which is not cached. */
  readonly invalidate: Effect.Effect<void>;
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
        const learned = yield* PubSub.unbounded<Learned>();
        // By binary. Codex is told the app the accounts sign in as.
        const codex = yield* Cache.makeWith(
          (binary: string) =>
            SubscriptionAccounts.use(({ client }) =>
              askCodex(binary, client),
            ).pipe(
              Effect.provideService(ChildProcessSpawner, spawner),
              Effect.tap((answer) =>
                answer === undefined
                  ? Effect.void
                  : PubSub.publish(learned, { plan: CODEX_PLAN }),
              ),
            ),
          {
            capacity: 4,
            timeToLive: () => CODEX_TTL,
            requireServicesAt: 'lookup',
          },
        );
        // The CLI a plan's account is checked against is the one on the
        // search path with the app's directories, where the other commands
        // are: a desktop app started from the dock has a search path
        // without the folders a CLI is installed to. Only a real executable
        // can be spawned, so on Windows an npm shim is no find.
        const codexOnPath = Effect.suspend(() => {
          const binary = whichOnExtendedPath('codex', dirs(), {
            pathExt: '.EXE',
          });
          return binary === null ? Effect.undefined : Cache.get(codex, binary);
        });
        // Each answer a Codex CLI gave in the last minute.
        const codexAnswers = Effect.map(Cache.values(codex), (answers) =>
          [...answers].filter((answer) => answer !== undefined),
        );
        // By plan, then account.
        const observed = new Map<string, PlanReading>();
        const observedKey = (plan: ReplyPlanRoute, account: string) =>
          `${plan}\0${account}`;
        const cache = yield* Cache.makeWith(
          (key: EndpointKey) =>
            Effect.tap(askEndpoint(key), (usage) =>
              'unknown' in usage
                ? Effect.void
                : PubSub.publish(learned, { plan: key.route }),
            ),
          {
            capacity: 16,
            timeToLive: () => ENDPOINT_TTL,
            requireServicesAt: 'lookup',
          },
        );
        // An account's latest reading: its last reply's, or a later answer
        // of a Codex CLI signed in to it.
        const latest = (
          plan: ReplyPlanRoute,
          status: SubscriptionSessionStatus,
          account: SubscriptionAccountStatus,
          answers: readonly CodexAnswer[],
        ): PlanReading | undefined =>
          [
            observed.get(observedKey(plan, account.key)),
            ...answers.filter((answer) => signedInTo(status, account, answer)),
          ].reduce<PlanReading | undefined>(
            (found, reading) =>
              reading && (!found || reading.at > found.at)
                ? { at: reading.at, windows: reading.windows }
                : found,
            undefined,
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
          if (needsReading) yield* codexOnPath;
          const answers = yield* codexAnswers;
          return accounts.flatMap((account) => {
            const reading = latest(plan, status, account, answers);
            return reading
              ? [{ account: account.key, usage: { plan, ...reading } }]
              : [];
          });
        });
        const read: PlanQuotasShape['read'] = (route, config, account) => {
          if (isEndpointPlan(route))
            return Effect.gen(function* () {
              const region = planRegion(route, config);
              const { value: key } = yield* apiKey(
                yield* Secrets,
                PLAN_ROUTES[route].provider,
              );
              return key === undefined
                ? undefined
                : yield* Cache.get(cache, { route, region, key });
            }).pipe(
              Effect.catchCause((cause) =>
                failed(route, 'request_failed', Cause.squash(cause)),
              ),
            );
          if (!isReplyPlan(route)) return Effect.undefined;
          return Effect.map(
            replies(route, ({ accounts, active }) =>
              accounts.filter(({ key }) => key === (account ?? active?.key)),
            ),
            ([known]): PlanUsage =>
              known?.usage ?? { plan: route, unknown: 'unobserved' },
          );
        };
        const restored: PlanQuotasShape['restored'] = Effect.fnUntraced(
          function* (route, config, account) {
            const news = yield* PubSub.subscribe(learned);
            let usedUp: readonly PlanUsageWindow[] = [];
            for (;;) {
              const usage = yield* read(route, config, account);
              if (usage !== undefined && 'windows' in usage) {
                const { windows } = usage;
                const full = windows.filter((w) => w.percentUsed >= 100);
                if (full.length > 0) usedUp = full;
                else if (
                  usedUp.length > 0 &&
                  usedUp.every(({ name, model }) =>
                    windows.some(
                      (w) =>
                        w.name === name &&
                        w.model === model &&
                        w.percentUsed <= RECOVERED_PERCENT,
                    ),
                  )
                )
                  return;
              }
              for (;;) {
                const about = yield* PubSub.take(news);
                if (
                  about.plan === route &&
                  (about.account === undefined || about.account === account)
                )
                  break;
              }
            }
          },
          Effect.scoped,
        );
        return PlanQuotas.of({
          read,
          restored,
          codexCli: Effect.fnUntraced(function* (binary) {
            const answer = yield* Cache.get(codex, binary);
            if (!answer) return undefined;
            const status = yield* readSubscriptionStatus(
              yield* SubscriptionAccounts,
              CODEX_PLAN,
            );
            const { at, windows } = answer;
            return status?.active && signedInTo(status, status.active, answer)
              ? {
                  ...(latest(CODEX_PLAN, status, status.active, [
                    answer,
                    ...(yield* codexAnswers),
                  ]) ?? { at, windows }),
                  plan: CODEX_PLAN,
                }
              : { at, windows };
          }),
          accounts: Effect.forEach(
            Struct.keys(PLAN_QUOTA_SOURCES).filter(isReplyPlan),
            (plan) => replies(plan, ({ accounts }) => accounts),
          ).pipe(Effect.map((plans) => plans.flat())),
          invalidate: Effect.andThen(
            Cache.invalidateAll(codex),
            Cache.invalidateAll(cache),
          ),
          observing: (plan, account, fetch) => {
            if (plan === null || account === undefined || !isReplyPlan(plan))
              return fetch;
            const key = observedKey(plan, account);
            return async (input, init) => {
              const response = await fetch(input, init);
              const at = clock.currentTimeMillisUnsafe();
              const usage = replyPlanUsage(plan, response.headers, at);
              if (usage !== null) {
                observed.set(key, { at, windows: usage.windows });
                PubSub.publishUnsafe(learned, { plan, account });
              }
              return response;
            };
          },
        });
      }),
    );
}

/** How much of a window may be used for it to count as back. A reading taken
 *  right after a limit can still be a little under 100%; a reset by the
 *  provider or a larger plan leaves far more room than that. */
const RECOVERED_PERCENT = 50;

/** A plan something was just learned of, and the account when known. */
interface Learned {
  readonly plan: PlanRoute;
  readonly account?: string;
}

/** How long the Codex CLI's answer serves before it is asked again. */
const CODEX_TTL = Duration.seconds(60);

/** What a Codex CLI answered for its own account, and when. */
type CodexAnswer = NonNullable<Effect.Success<ReturnType<typeof askCodex>>>;

/**
 * Whether the Codex CLI that gave `answer` is signed in to `account`, one of
 * `status`'s and itself signed in: the same workspace id. Token sharing may
 * omit the id; an email then names an account only when it is unique across
 * the full list, the inactive accounts included.
 */
const signedInTo = (
  status: SubscriptionSessionStatus,
  account: SubscriptionAccountStatus,
  answer: CodexAnswer,
): boolean => {
  if (!account.signedIn) return false;
  if (account.accountId !== undefined)
    return account.accountId === answer.accountId;
  if (!answer.email) return false;
  const named = status.accounts.filter(
    ({ email }) => email?.trim().toLowerCase() === answer.email,
  );
  return named.length === 1 && named[0]?.key === account.key;
};

/**
 * The ChatGPT plan's windows as the Codex CLI at `binary` reads them for
 * its own account (llm's `codexCliPlanUsage`), and when. Undefined when it
 * is signed out, cannot start, or does not answer in time.
 */
const askCodex = (binary: string, client: ClientIdentity) =>
  Effect.gen(function* () {
    const usage = yield* codexCliPlanUsage(binary, client);
    return usage && { ...usage, at: yield* Clock.currentTimeMillis };
  }).pipe(
    // A CLI that cannot start is an ordinary machine.
    Effect.catch((error) =>
      Effect.as(
        Effect.logDebug(`Codex was not asked for its limits: ${error.message}`),
        undefined,
      ),
    ),
  );

/** Whether a plan's quota is asked at its endpoint, with its key. */
export const isEndpointPlan = (route: PlanRoute): route is EndpointPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'endpoint';

const isReplyPlan = (route: PlanRoute): route is ReplyPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'reply';

/** A failed endpoint read's answer, its cause logged once here. An
 *  `HttpClientError` carries its request, the plan's key in its headers, so
 *  only its reason is logged. */
const failed = (
  plan: PlanRoute,
  unknown: 'invalid_credentials' | 'request_failed' | 'malformed_response',
  error: unknown,
): Effect.Effect<PlanUsage> => {
  const http = HttpClientError.isHttpClientError(error)
    ? error.reason
    : undefined;
  return logFailure(
    CHANNEL,
    `The ${plan} quota read failed: ${http === undefined ? toErrorMessage(error) : http._tag}`,
  )(
    http === undefined
      ? error
      : {
          reason: http._tag,
          status:
            http._tag === 'StatusCodeError' ? http.response.status : undefined,
        },
  ).pipe(Effect.as({ plan, unknown }));
};

/** Ask a coding plan's endpoint with the key. */
const askEndpoint = ({
  route,
  region,
  key,
}: EndpointKey): Effect.Effect<PlanUsage, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const { planName, windows } = yield* fetchPlanUsage(route, region, key);
    if (windows.length === 0)
      return yield* failed(
        route,
        'malformed_response',
        'The answer named no usage window.',
      );
    return {
      plan: route,
      ...(planName !== undefined && { planName }),
      windows,
      at: yield* Clock.currentTimeMillis,
    };
  }).pipe(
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
