/**
 * What a plan says of its quota: a coding plan's quota endpoint, one GET per
 * plan at the host its routes already use, the ChatGPT plan's reply
 * headers, and the Codex CLI's word for the account it is signed in to,
 * each read into named usage windows. The caller keeps the cache
 * and the presentation, and classifies a failure on the HTTP client's own
 * reason (`StatusCodeError` 401/403 is a refused key, `DecodeError` over a
 * `SyntaxError` a malformed body).
 */
import {
  Array as Arr,
  Duration,
  Effect,
  Number as Num,
  Option,
  Order,
  Predicate,
  Redacted,
  Schema,
  SchemaGetter,
  Stream,
} from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { Cause } from 'effect';
import type { HttpClientError } from 'effect/http';

import type { PlanRoute } from '../errors.js';
import type { ClientIdentity } from '../node.js';
import {
  GLM_BASE_URLS,
  KIMI_CODE_BASE_URL,
  type RegionalBaseUrl,
} from './providerPlugins.js';
import {
  namedWindowSpan,
  type PlanUsage,
  type PlanUsageWindow,
} from './planUsageSchema.js';

/**
 * How each plan states its quota: asked at its endpoint with its key, read
 * off its replies' headers, or nowhere this package reads. A plan added to
 * `PLAN_ROUTES` does not compile until it says which.
 */
export const PLAN_QUOTA_SOURCES = Object.freeze({
  'chatgpt-subscription': 'reply',
  'xai-subscription': null,
  'kimi-code-subscription': 'endpoint',
  'glm-coding-plan-subscription': 'endpoint',
} as const satisfies Record<PlanRoute, 'endpoint' | 'reply' | null>);

/** A plan with a quota endpoint. */
export type EndpointPlanRoute = {
  [K in PlanRoute]: (typeof PLAN_QUOTA_SOURCES)[K] extends 'endpoint'
    ? K
    : never;
}[PlanRoute];

/** A plan whose replies state its quota. */
export type ReplyPlanRoute = {
  [K in PlanRoute]: (typeof PLAN_QUOTA_SOURCES)[K] extends 'reply' ? K : never;
}[PlanRoute];

/** The platform a two-platform provider's key belongs to. */
export type ProviderRegion = keyof RegionalBaseUrl;

/** Each endpoint plan's request: where, with which headers, read how. A
 *  plan whose provider has one platform ignores the region. */
const QUOTA_ENDPOINTS: Record<
  EndpointPlanRoute,
  (
    region: ProviderRegion,
    key: string,
  ) => {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly parse: (json: unknown) => PlanUsage;
  }
> = {
  'kimi-code-subscription': (_region, key) => ({
    url: `${KIMI_CODE_BASE_URL}/usages`,
    headers: { Accept: 'application/json', Authorization: `Bearer ${key}` },
    parse: parseKimiCodeUsage,
  }),
  // On the same host as the region's Responses endpoint.
  'glm-coding-plan-subscription': (region, key) => ({
    url: new URL('/api/monitor/usage/quota/limit', GLM_BASE_URLS[region]).href,
    headers: {
      Accept: 'application/json',
      'Accept-Language': 'en-US,en',
      Authorization: key,
      'Content-Type': 'application/json',
    },
    parse: parseGlmCodingPlanUsage,
  }),
};

/** The one deadline over a usage request and its body read. */
const REQUEST_TIMEOUT = Duration.seconds(15);

/**
 * Fetch and read a plan's usage at its quota endpoint with its API key, on
 * the platform `region` names.
 */
export function fetchPlanUsage(
  route: EndpointPlanRoute,
  region: ProviderRegion,
  apiKey: Redacted.Redacted<string>,
): Effect.Effect<
  PlanUsage,
  HttpClientError.HttpClientError | Cause.TimeoutError,
  HttpClient.HttpClient
> {
  const { url, headers, parse } = QUOTA_ENDPOINTS[route](
    region,
    Redacted.value(apiKey),
  );
  return HttpClient.get(url, { headers }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.json),
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.map(parse),
  );
}

/**
 * The quota windows a reply on `route` states in its headers; `receivedAt`
 * (epoch milliseconds) dates a reset given as seconds from the reply. Null
 * when the headers state no window.
 */
export function replyPlanUsage(
  route: ReplyPlanRoute,
  headers: Headers,
  receivedAt: number,
): PlanUsage | null {
  switch (route) {
    case 'chatgpt-subscription':
      return chatgptReplyUsage(headers, receivedAt);
  }
}

// ============================================================================
// Loose wire fields
// ============================================================================

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | undefined {
  return Predicate.isObject(value) ? value : undefined;
}

const nonBlankString = Schema.Trim.check(Schema.isMinLength(1));

/** A loosely-typed wire number: a real number, or a non-blank numeric string
 *  (provider responses mix both for the same logical field). A blank string
 *  is refused rather than read as `Number('') === 0`. */
const looseFiniteNumber = Schema.Union([
  Schema.Finite,
  nonBlankString.pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.Number(),
      encode: SchemaGetter.String(),
    }),
  ),
]);

const readNumber = Schema.decodeUnknownOption(looseFiniteNumber);

/** A wire timestamp as epoch ms: an epoch number (seconds or milliseconds)
 *  or a string `Date.parse` takes. A value that reads as a number is never
 *  handed to `Date.parse`, which takes some numeric strings as dates
 *  (`Date.parse('-1')` is 2001-01-01), so a negative epoch is none. */
function readTimestamp(value: unknown): Option.Option<number> {
  const numeric = readNumber(value);
  if (Option.isSome(numeric)) {
    const epoch = numeric.value;
    return epoch < 0
      ? Option.none()
      : Option.some(Math.trunc(epoch < 100_000_000_000 ? epoch * 1000 : epoch));
  }
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? Option.none() : Option.some(parsed);
}

/** A reader of the first field, by alias, that `read` takes. Each plan
 *  states the same concept under several wire spellings (`reset_at` /
 *  `resets_at` / `resetTime` / …). */
const fieldReader =
  <Value>(read: (value: unknown) => Option.Option<Value>) =>
  (object: JsonObject | undefined, ...keys: readonly string[]) =>
    Option.getOrUndefined(Arr.findFirst(keys, (key) => read(object?.[key])));

const stringField = fieldReader(Schema.decodeUnknownOption(nonBlankString));
const numberField = fieldReader(readNumber);
const timestampField = fieldReader(readTimestamp);

function usageWindow(
  name: string,
  usage: { readonly used?: number; readonly remaining?: number },
  resetAt: number | undefined,
  /** The span the reply states; otherwise its name's. */
  stated?: number,
): PlanUsageWindow | undefined {
  let percentUsed: number | undefined;
  if (usage.used !== undefined) {
    percentUsed = Num.clamp(usage.used, { minimum: 0, maximum: 100 });
  } else if (usage.remaining !== undefined) {
    percentUsed =
      100 - Num.clamp(usage.remaining, { minimum: 0, maximum: 100 });
  }
  if (percentUsed === undefined) return undefined;
  return {
    name,
    percentUsed,
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(stated !== undefined
      ? { windowMinutes: stated }
      : namedWindowSpan(name)),
  };
}

// ============================================================================
// ChatGPT reply headers
// ============================================================================

/** The windows a ChatGPT-plan reply names in its headers. */
const CHATGPT_WINDOWS = ['primary', 'secondary'] as const;

/**
 * The quota windows a reply on the ChatGPT plan states in its headers
 * (`x-codex-<window>-used-percent`, `-window-minutes`, `-reset-at`,
 * `-reset-after-seconds`, for the `primary` and `secondary` windows). The
 * names are an outside gateway's reading of the Codex backend
 * (yetone/magpie, `internal/gateway/codex_limits.go`); no reply recorded in
 * this repository carries them, so a reply without them states no window.
 * `receivedAt` (epoch milliseconds) dates a reset given only as seconds
 * from the reply. Null when the headers state no window.
 */
function chatgptReplyUsage(
  headers: Headers,
  receivedAt: number,
): PlanUsage | null {
  const windows = CHATGPT_WINDOWS.flatMap((name) => {
    const field = (suffix: string) => headers.get(`x-codex-${name}-${suffix}`);
    const fields = {
      used: field('used-percent'),
      minutes: field('window-minutes'),
      resetAt: field('reset-at'),
      resetAfter: field('reset-after-seconds'),
    };
    const after = numberField(fields, 'resetAfter');
    const window = usageWindow(
      name,
      { used: numberField(fields, 'used') },
      timestampField(fields, 'resetAt') ??
        (after === undefined
          ? undefined
          : receivedAt + Math.round(after * 1000)),
      numberField(fields, 'minutes'),
    );
    return window === undefined ? [] : [window];
  });
  return windows.length === 0 ? null : { windows };
}

// ============================================================================
// The Codex CLI
// ============================================================================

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

/** The ChatGPT plan's windows as a Codex CLI reads them, and the account
 *  it read them for. */
interface CodexCliPlanUsage extends PlanUsage {
  /** The workspace the CLI is signed in to; token sharing may omit it. */
  readonly accountId?: string | null;
  /** The account's email, trimmed and lower-cased. */
  readonly email?: string;
}

/**
 * The ChatGPT plan's windows as the Codex CLI at `binary` reads them for
 * the account it is signed in to (`codex app-server`,
 * `account/rateLimits/read`), with that account's id and email: the same
 * `primary` and `secondary` windows a reply's headers name. Codex makes the
 * request with its own sign-in; nothing of `client` but its name is sent.
 * Undefined when it is signed out, names no window, or does not answer in
 * time. Fails when `binary` cannot start. Only a real executable can be
 * spawned, so on Windows an npm shim is not one. `home` is the
 * `CODEX_HOME` whose sign-in it reads, when not this process's own.
 */
export const codexCliPlanUsage = (
  binary: string,
  client: ClientIdentity,
  home?: string,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(binary, ['app-server'], {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'ignore',
        ...(home !== undefined && {
          env: { CODEX_HOME: home },
          extendEnv: true,
        }),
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
    const windows = CHATGPT_WINDOWS.flatMap((name) => {
      const stated = result.rateLimits[name];
      const window =
        stated == null
          ? undefined
          : usageWindow(
              name,
              { used: stated.usedPercent },
              timestampField(stated, 'resetsAt'),
              stated.windowDurationMins ?? undefined,
            );
      return window === undefined ? [] : [window];
    });
    return windows.length === 0
      ? undefined
      : ({
          accountId: result.accountId,
          email,
          windows,
        } satisfies CodexCliPlanUsage);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOption(REQUEST_TIMEOUT),
    Effect.map(Option.getOrUndefined),
  );

// ============================================================================
// Kimi Code
// ============================================================================

function kimiWindow(name: string, value: unknown): PlanUsageWindow | undefined {
  const item = asObject(value);
  const detail = asObject(item?.detail) ?? item;
  const limit = numberField(detail, 'limit', 'max_value_usd', 'maxValueUsd');
  const remaining = numberField(detail, 'remaining');
  let used = numberField(detail, 'used', 'used_value_usd', 'usedValueUsd');
  if (used === undefined && limit !== undefined && remaining !== undefined) {
    used = Math.max(0, limit - remaining);
  }
  if (used === undefined || limit === undefined || limit <= 0) {
    return undefined;
  }
  return usageWindow(
    name,
    { used: (used / limit) * 100 },
    timestampField(detail, 'resetTime', 'resets_at', 'reset_at'),
  );
}

function parseKimiCodeUsage(body: unknown): PlanUsage {
  const root = asObject(body);
  const data = asObject(root?.data) ?? root;
  const windows = new Map<string, PlanUsageWindow>();
  const add = (name: string, value: unknown) => {
    const window = kimiWindow(name, value);
    if (window) windows.set(name, window);
  };
  const limits = data?.limits;

  if (Arr.isArray(limits)) {
    for (const [index, item] of limits.entries()) {
      const rawName = stringField(asObject(item), 'name', 'type', 'quota_type');
      add(rawName ?? (index === 0 ? 'five_hour' : `limit_${index + 1}`), item);
    }
  } else {
    for (const [name, value] of Object.entries(asObject(limits) ?? {})) {
      add(name, value);
    }
  }

  add('weekly_limit', data?.usage);

  return {
    planName: stringField(data, 'plan', 'plan_name', 'account_status'),
    windows: [...windows.values()],
  };
}

// ============================================================================
// GLM Coding Plan
// ============================================================================

const glmReset = (limit: JsonObject) =>
  timestampField(limit, 'nextResetTime', 'resetTime', 'resets_at');

function parseGlmCodingPlanUsage(body: unknown): PlanUsage {
  const root = asObject(body);
  if (root?.success === false) return { windows: [] };
  const data = asObject(root?.data) ?? root;
  const limits = (Array.isArray(data?.limits) ? data.limits : []).filter(
    (value): value is JsonObject =>
      ['TOKENS_LIMIT', 'CREDIT_LIMIT'].includes(
        stringField(asObject(value), 'type')?.toUpperCase() ?? '',
      ),
  );
  const ofUnit = (unit: number) =>
    limits.find((limit) => numberField(limit, 'unit') === unit);
  const named = { five_hour: ofUnit(3), weekly: ofUnit(6) };
  // A window its unit does not name takes the soonest reset left; one that
  // states none leads, in the reply's order.
  const rest = limits
    .filter((limit) => limit !== named.five_hour && limit !== named.weekly)
    .toSorted((a, b) =>
      Order.Number(glmReset(a) ?? -Infinity, glmReset(b) ?? -Infinity),
    );
  return {
    planName: stringField(data, 'level', 'plan', 'plan_name'),
    windows: (['five_hour', 'weekly'] as const).flatMap((name) => {
      const limit = named[name] ?? rest.shift();
      const window =
        limit &&
        usageWindow(
          name,
          {
            used: numberField(limit, 'percentage', 'used_percent'),
            remaining: numberField(limit, 'remaining_percent'),
          },
          glmReset(limit),
        );
      return window ? [window] : [];
    }),
  };
}
