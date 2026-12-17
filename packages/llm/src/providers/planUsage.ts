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
  Result,
  Schema,
  SchemaGetter,
  SchemaIssue,
  Stream,
} from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { Cause, SchemaAST } from 'effect';
import type { HttpClientError } from 'effect/http';

import type { PlanRoute } from '../errors.js';
import type { ClientIdentity } from '../node.js';
import {
  GLM_BASE_URLS,
  KIMI_CODE_BASE_URL,
  type RegionalBaseUrl,
} from './providerPlugins.js';

/** One quota window of a plan, as a share of its limit. */
export interface PlanUsageWindow {
  /** The provider's own name for the window (`five_hour`, `weekly`). */
  readonly name: string;
  /** The model the window limits, when the plan meters one model on its
   *  own; absent for a window of the whole plan. */
  readonly model?: string;
  readonly percentUsed: number;
  /** When the window resets, in epoch milliseconds. */
  readonly resetAt?: number;
  /** How long the window is, in minutes, when the provider says. */
  readonly windowMinutes?: number;
}

/** A plan's reported usage. No window means the body named none it reads. */
export interface PlanUsage {
  /** The plan's tier as the provider names it, when the body says. */
  readonly planName?: string;
  readonly windows: readonly PlanUsageWindow[];
}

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

const timestampIssue = (
  message: string,
  value: unknown,
  options: SchemaAST.ParseOptions,
) => Effect.fail(new SchemaIssue.InvalidValue({ message }, value, options));

/** A wire timestamp expressed as an epoch number (seconds or milliseconds,
 *  whichever `looseFiniteNumber` resolves to) or an ISO 8601 (or otherwise
 *  `Date.parse`-able) string, normalized to epoch ms. A value that parses as
 *  a number commits to the numeric interpretation — a negative epoch is
 *  rejected outright rather than falling through to `Date.parse`, which
 *  accepts some non-ISO numeric-looking strings as dates (`Date.parse('-1')`
 *  resolves to 2001-01-01). */
const timestampMsField = Schema.Unknown.pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transformEffect((value, options) => {
      const numeric = Schema.decodeUnknownResult(looseFiniteNumber)(value);
      if (Result.isSuccess(numeric)) {
        if (numeric.success < 0) {
          return timestampIssue('negative epoch timestamp', value, options);
        }
        return Effect.succeed(
          Math.trunc(
            numeric.success < 100_000_000_000
              ? numeric.success * 1000
              : numeric.success,
          ),
        );
      }
      if (typeof value !== 'string') {
        return timestampIssue('not a timestamp', value, options);
      }
      const parsed = Date.parse(value);
      if (Number.isNaN(parsed)) {
        return timestampIssue('not a parseable date string', value, options);
      }
      return Effect.succeed(parsed);
    }),
    // A provider response is read one way; nothing encodes a timestamp back.
    encode: SchemaGetter.forbidden(() => 'decode-only'),
  }),
);

/** Pick the first field, by alias, that parses against `schema`. Each plan
 *  reads the same concept under several wire spellings (`reset_at` /
 *  `resets_at` / `resetTime` / …). */
function pickField<Value>(
  schema: Schema.Codec<Value, unknown>,
  object: JsonObject | undefined,
  keys: readonly string[],
): Value | undefined {
  const decode = Schema.decodeUnknownOption(schema);
  return Option.getOrUndefined(
    Arr.findFirst(keys, (key) => decode(object?.[key])),
  );
}

function stringField(
  object: JsonObject | undefined,
  ...keys: readonly string[]
): string | undefined {
  return pickField(nonBlankString, object, keys);
}

function numberField(
  object: JsonObject | undefined,
  ...keys: readonly string[]
): number | undefined {
  return pickField(looseFiniteNumber, object, keys);
}

function timestampField(
  object: JsonObject | undefined,
  ...keys: readonly string[]
): number | undefined {
  return pickField(timestampMsField, object, keys);
}

/** How long the windows this module names are, in minutes: a name this
 *  module mints, so its span is known here and nowhere else. */
const NAMED_WINDOW_MINUTES: Readonly<Record<string, number>> = Object.freeze({
  five_hour: 5 * 60,
  seven_day: 7 * 24 * 60,
  weekly: 7 * 24 * 60,
  weekly_limit: 7 * 24 * 60,
});

function usageWindow(
  name: string,
  usage: { readonly used?: number; readonly remaining?: number },
  resetAt: number | undefined,
  /** The span the reply states; otherwise the span of a name minted here. */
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
  const windowMinutes = stated ?? NAMED_WINDOW_MINUTES[name];
  return {
    name,
    percentUsed,
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(windowMinutes !== undefined ? { windowMinutes } : {}),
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
        (after === undefined ? undefined : receivedAt + after * 1000),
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
export interface CodexCliPlanUsage extends PlanUsage {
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
 * spawned, so on Windows an npm shim is not one.
 */
export const codexCliPlanUsage = (binary: string, client: ClientIdentity) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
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

  if (Array.isArray(limits)) {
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

  // Older responses named the two quota records directly and reported USD
  // usage rather than limit/remaining counts.
  add('five_hour', data?.quota_5_hour);
  add('seven_day', data?.quota_7_day);

  return {
    planName: stringField(data, 'plan', 'plan_name', 'account_status'),
    windows: [...windows.values()],
  };
}

// ============================================================================
// GLM Coding Plan
// ============================================================================

interface GlmLimitEntry {
  readonly value: JsonObject;
  readonly resetAt?: number;
}

function classifyGlmLimits(values: readonly unknown[]): {
  readonly fiveHour?: GlmLimitEntry;
  readonly weekly?: GlmLimitEntry;
} {
  let fiveHour: GlmLimitEntry | undefined;
  let weekly: GlmLimitEntry | undefined;
  const unclassified: GlmLimitEntry[] = [];

  for (const value of values) {
    const item = asObject(value);
    if (!item) continue;
    const type = stringField(item, 'type')?.toUpperCase();
    if (type !== 'TOKENS_LIMIT' && type !== 'CREDIT_LIMIT') continue;
    const entry = {
      value: item,
      resetAt: timestampField(item, 'nextResetTime', 'resetTime', 'resets_at'),
    };
    const unit = numberField(item, 'unit');
    if (unit === 3 && !fiveHour) fiveHour = entry;
    else if (unit === 6 && !weekly) weekly = entry;
    else unclassified.push(entry);
  }

  // Soonest reset first; entries that state none lead, in the reply's order.
  const byReset = Order.mapInput(
    Order.Number,
    (entry: GlmLimitEntry) => entry.resetAt ?? -Infinity,
  );
  for (const entry of Arr.sort(unclassified, byReset)) {
    if (!fiveHour) fiveHour = entry;
    else if (!weekly) weekly = entry;
  }
  return { fiveHour, weekly };
}

/** A window's key in a reply's windows: one per model and name, so a
 *  model's window never replaces the plan's of the same name. */
const windowKey = ({ name, model }: PlanUsageWindow): string =>
  model === undefined ? name : `${model}:${name}`;

function addRemainingWindows(
  windows: Map<string, PlanUsageWindow>,
  value: unknown,
  model?: string,
): void {
  const object = asObject(value);
  if (!object) return;
  const add = (window: PlanUsageWindow | undefined) => {
    if (window === undefined) return;
    const scoped = model === undefined ? window : { ...window, model };
    windows.set(windowKey(scoped), scoped);
  };
  add(
    usageWindow(
      'five_hour',
      {
        remaining: numberField(
          object,
          'current_interval_remaining_percent',
          'currentIntervalRemainingPercent',
        ),
      },
      timestampField(
        object,
        'current_interval_end_time',
        'currentIntervalEndTime',
        'interval_end_time',
      ),
    ),
  );
  add(
    usageWindow(
      'weekly',
      {
        remaining: numberField(
          object,
          'current_weekly_remaining_percent',
          'currentWeeklyRemainingPercent',
        ),
      },
      timestampField(
        object,
        'weekly_end_time',
        'weeklyEndTime',
        'current_weekly_end_time',
      ),
    ),
  );

  const modelRemains = object.model_remains ?? object.modelRemains;
  if (Array.isArray(modelRemains)) {
    for (const modelRemain of modelRemains) {
      // An entry that names no model still limits one model, not the plan.
      const modelName = stringField(
        asObject(modelRemain),
        'model_name',
        'modelName',
      );
      addRemainingWindows(windows, modelRemain, modelName ?? 'model');
    }
  } else {
    for (const [modelName, remains] of Object.entries(
      asObject(modelRemains) ?? {},
    )) {
      addRemainingWindows(windows, remains, modelName);
    }
  }
}

function parseGlmCodingPlanUsage(body: unknown): PlanUsage {
  const root = asObject(body);
  if (root?.success === false) return { windows: [] };
  const data = asObject(root?.data) ?? root;
  const windows = new Map<string, PlanUsageWindow>();
  const classified = classifyGlmLimits(
    Array.isArray(data?.limits) ? data.limits : [],
  );

  for (const [name, entry] of [
    ['five_hour', classified.fiveHour],
    ['weekly', classified.weekly],
  ] as const) {
    if (!entry) continue;
    const window = usageWindow(
      name,
      {
        used: numberField(entry.value, 'percentage', 'used_percent'),
        remaining: numberField(entry.value, 'remaining_percent'),
      },
      entry.resetAt,
    );
    if (window) windows.set(name, window);
  }

  addRemainingWindows(windows, data);

  return {
    planName: stringField(data, 'level', 'plan', 'plan_name'),
    windows: [...windows.values()],
  };
}
