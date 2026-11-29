// Third-party imports
import { Schema, Struct } from 'effect';

// Local imports - canonical protocol binding
import {
  CountSchema,
  ModelOriginSchema,
  TurnProtocolSchema,
  TurnUsageSchema,
} from './protocol.js';
import type { ModelOrigin } from './protocol.js';
import type { ApiKeyProviderId } from './providers/providerPlugins.js';

// Local imports - canonical messages

/** Remote work a provider accepted: enough to observe or cancel it later. */
export const RemoteOperationSchema = Schema.Struct({
  origin: ModelOriginSchema.mapFields(
    Struct.assign({
      protocol: TurnProtocolSchema.pick([
        'openai-responses',
        'google-interactions',
      ]),
    }),
  ),
  providerResponseId: Schema.NonEmptyString,
});
/** {@link RemoteOperationSchema}'s value. */
export type RemoteOperation = typeof RemoteOperationSchema.Type;

/**
 * An accepted remote operation from a submit site: the origin narrowed to the
 * two background-capable protocols with the id the provider gave. The decode
 * throws when the origin is not background-capable, which is a programming
 * error at the submit site, not a provider reply to classify.
 */
export const remoteOperation = (
  origin: ModelOrigin,
  providerResponseId: string,
): RemoteOperation =>
  Schema.decodeUnknownSync(RemoteOperationSchema)({
    origin,
    providerResponseId,
  });

/**
 * The subscription plans a model can bill through instead of the caller's
 * API credit, keyed by the route that bills through each. `provider` is the
 * account the plan bills; a route names its plan as `plan`, so it bills
 * `plan ?? 'api-key'`. A `session` plan is the `plan` of a `session` route:
 * it signs in with an OAuth session and renews its token once on a 401, and
 * a resumed run keeps it only on the backend it ran on. A `key` plan is the
 * `plan` of an `api-key` route on a provider console key (`null` for a key
 * paid per token). For either kind a used-up quota asks before moving the
 * run to the model's own key: the retry request offers the move, and only
 * the person's answer takes it, because it starts spending API credit.
 * Hosts store these spellings, so a key is never renamed.
 */
export const PLAN_ROUTES = Object.freeze({
  'chatgpt-subscription': Object.freeze({
    provider: 'openai',
    credential: 'session',
  }),
  'xai-subscription': Object.freeze({ provider: 'xai', credential: 'session' }),
  'kimi-code-subscription': Object.freeze({
    provider: 'kimiCode',
    credential: 'key',
  }),
  'glm-coding-plan-subscription': Object.freeze({
    provider: 'glm',
    credential: 'key',
  }),
}) satisfies Readonly<
  Record<
    string,
    {
      readonly provider: ApiKeyProviderId;
      readonly credential: 'session' | 'key';
    }
  >
>;

/** A subscription plan, named by the route that bills through it. */
export type PlanRoute = keyof typeof PLAN_ROUTES;

/** A plan whose quota a request can exhaust. */
const PlanRouteSchema = Schema.Literals(Struct.keys(PLAN_ROUTES));
/** The route a binding bills through: a plan, or the caller's API key. */
export type BillingRoute = PlanRoute | 'api-key';

/** A model failure's fields as data: what {@link ModelError} carries. */
export const ModelErrorFieldsSchema = Schema.Struct({
  /** The class of failure, each one a decision some reader makes: a
   *  request this route cannot carry (nothing to repeat), a credential the
   *  provider refused (renewed once), an overflowed window (compacted and
   *  resent), a chained response the provider no longer holds (resent
   *  unchained), the network (the route's), or the provider's own
   *  rejection, a reply it ended or could not be read included. What else
   *  a failure says is its `message`, its `status`, its `quota` and its
   *  `retryAfterMs`. */
  kind: Schema.Literals([
    'invalid-request',
    'authentication',
    'context-overflow',
    'continuation-gone',
    'transport',
    'provider-rejection',
  ]),
  message: Schema.String,
  /** Text emitted before this attempt failed, when the caller observed it. */
  partialText: Schema.optional(Schema.String),
  /** What the provider billed for a response it refused to finish, when it
   *  reported it (Anthropic's overflowed turn). */
  usage: Schema.optional(TurnUsageSchema),
  requestId: Schema.optional(Schema.String),
  responseId: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Int),
  /** Whether repeating the request unchanged can succeed. */
  retryable: Schema.Boolean,
  /**
   * What the failure is evidence about beyond this request: `model` for a
   * limit the provider scoped to one model, `route` for the shared provider,
   * credential and endpoint (an unscoped rate limit, a server failure, a
   * timeout or conflict, the network). Absent when it says nothing about
   * either.
   */
  scope: Schema.optional(Schema.Literals(['model', 'route'])),
  /**
   * The provider's own "come back in" delay, in milliseconds, as its
   * response stated it. The retry gate reads this instead of guessing a
   * backoff, so a rate limit waits exactly as long as it was told to.
   */
  retryAfterMs: Schema.optional(CountSchema),
  /** What a failure that used up a quota used up: a plan, or the account's
   *  credit (`plan: null`). Such a failure is not retryable as it is: a
   *  retry carries the route's switch. */
  quota: Schema.optional(
    Schema.Struct({
      plan: Schema.NullOr(PlanRouteSchema),
      /** The plan's tier as the provider names it (ChatGPT's `pro`). */
      planType: Schema.optional(Schema.String),
      resetsInMs: Schema.optional(CountSchema),
    }),
  ),
  operation: Schema.optional(RemoteOperationSchema),
});
/** A {@link ModelError}'s fields: the wire fields and the local `cause`. */
export type ModelErrorFields = typeof ModelErrorFieldsSchema.Type & {
  readonly cause?: unknown;
};

/** A server failure, a timeout, a conflict or a rate limit: worth repeating. */
export const isRetryableStatus = (status: number): boolean =>
  status >= 500 || status === 408 || status === 409 || status === 429;

/** Whether a failure of `kind` can succeed when repeated, absent other evidence. */
function retryableByDefault(
  kind: ModelErrorFields['kind'],
  status: number | undefined,
): boolean {
  switch (kind) {
    case 'transport':
      return true;
    case 'provider-rejection':
      return status === undefined || isRetryableStatus(status);
    case 'invalid-request':
    case 'authentication':
    case 'context-overflow':
    case 'continuation-gone':
      return false;
  }
}

/**
 * Typed provider failure. Fiber interruption remains outside this channel.
 * `retryable` and `scope` default from the kind and status; the binding that
 * read the vendor's reply states them where the reply says more. The local
 * `cause` rides as `Error.cause`, outside the wire fields.
 */
export class ModelError extends Schema.TaggedError<ModelError>()('ModelError', {
  ...ModelErrorFieldsSchema.fields,
  cause: Schema.optional(Schema.Defect()),
}) {
  // The constructor fills `retryable` and `scope` from the status. Decoding a
  // stored ModelError passes the same fields through it, which is intended.
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(
    fields: Omit<ModelErrorFields, 'retryable'> & {
      readonly retryable?: boolean;
    },
  ) {
    const { status } = fields;
    super({
      ...fields,
      retryable: fields.retryable ?? retryableByDefault(fields.kind, status),
      ...(fields.scope === undefined &&
      status !== undefined &&
      isRetryableStatus(status)
        ? { scope: 'route' as const }
        : {}),
    });
  }
}

/**
 * A `ModelError` completed with what an outer scope knows. A field the error
 * already carries is never overwritten: the scope nearest the failure, such
 * as the turn assembly that learned the returned model, recorded it first.
 * `message` and `cause` live on `Error` as own non-enumerable properties, so
 * the spread that carries every other field would drop both; restating them
 * keeps a re-thrown error's text and origin.
 */
export const fillModelError = (
  error: ModelError,
  known: Partial<ModelErrorFields>,
): ModelError =>
  new ModelError({
    ...error,
    message: error.message,
    cause: error.cause,
    ...Object.fromEntries(
      Object.entries(known).filter(
        ([key, value]) =>
          value !== undefined && Reflect.get(error, key) === undefined,
      ),
    ),
  });

/** The message of a thrown value. */
export const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Whether an HTTP status is 401 or 403, the statuses an API answers a
 * credential it refuses with. The one reading of that status test, for a
 * model provider, an OAuth token endpoint and any other HTTP API a TeXRA
 * package calls. A caller whose API gives a 403 another meaning refines it
 * first: GitHub answers a valid token over its rate limit with a 403 and
 * rate-limit headers.
 */
export const isAuthFailureStatus = (status: number | undefined): boolean =>
  status === 401 || status === 403;

/**
 * Every provider's failure mapping treats an {@link isAuthFailureStatus}
 * status as `authentication` and anything else the provider rejected as
 * `provider-rejection`, except where a provider's own reply names the
 * credential (Google answers an invalid key with a 400;
 * `SdkHttpFailure.credentialRejected`).
 */
export const authOrRejectionKind = (
  status: number | undefined,
): 'authentication' | 'provider-rejection' =>
  isAuthFailureStatus(status) ? 'authentication' : 'provider-rejection';

/**
 * The delay one response asks the caller to wait, in milliseconds:
 * `retry-after-ms` where the provider sends it, else `retry-after` as
 * seconds or as an HTTP date. Undefined when the response says nothing —
 * the caller's own backoff then owns the wait.
 */
function retryAfterMsOf(headers: Headers | undefined): number | undefined {
  // `Number('')` and `Number(null)` are both 0, so an absent header has to be
  // recognised as absent before it is read as a delay of zero.
  const read = (name: string): string | undefined => {
    const value = headers?.get(name);
    return value === null || value === undefined || value.trim() === ''
      ? undefined
      : value.trim();
  };
  const delay = (ms: number): number | undefined => {
    const rounded = Math.round(ms);
    return ms >= 0 && Number.isSafeInteger(rounded) ? rounded : undefined;
  };
  const explicit = read('retry-after-ms');
  if (explicit !== undefined) {
    const ms = delay(Number(explicit));
    if (ms !== undefined) return ms;
  }
  const retryAfter = read('retry-after');
  if (retryAfter === undefined) return undefined;
  // A number is seconds and never a date: `Date.parse('-1')` is the year
  // 2001, which would read as "retry now".
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds)) return delay(seconds * 1000);
  const date = Date.parse(retryAfter);
  return delay(Math.max(0, date - Date.now()));
}

/** The HTTP facts a provider SDK's error carries, when the failure had a reply. */
interface SdkHttpFailure {
  readonly status?: number;
  readonly headers?: Headers;
  readonly requestId?: string | null;
  /** The reply says the credential itself was refused, whatever its status. */
  readonly credentialRejected?: boolean;
}

/**
 * The HTTP facts to read from a provider SDK failure: those of an `APIError`
 * that is not a connection error (a connection error never reached a reply).
 * The SDK's two error classes are passed in so this module imports no provider
 * SDK; both direct SDKs spell `status`, `headers` and `requestID` identically.
 */
export const sdkHttpFailure = (
  cause: unknown,
  apiError: new (...args: never[]) => {
    readonly status: number | undefined;
    readonly headers: Headers | undefined;
    readonly requestID: string | null | undefined;
  },
  apiConnectionError: new (...args: never[]) => unknown,
): SdkHttpFailure | undefined =>
  cause instanceof apiError && !(cause instanceof apiConnectionError)
    ? {
        status: cause.status,
        headers: cause.headers,
        requestId: cause.requestID,
      }
    : undefined;

/**
 * The one classification of a provider SDK failure. A `SyntaxError` is a
 * reply that could not be read (the provider's rejection, as its message
 * says), a failure with an HTTP reply is an authentication or provider
 * rejection by its status, and anything else is transport. Each protocol
 * only extracts `http` from its own SDK's error type.
 */
export function sdkModelError(
  cause: unknown,
  http: SdkHttpFailure | undefined,
  fallbackMessage: string,
): ModelError {
  const retryAfterMs = retryAfterMsOf(http?.headers);
  // The server's own word that repeating cannot help, which the SDKs obey
  // too. Its `true` is not taken over a status that cannot succeed again.
  const doNotRetry = http?.headers?.get('x-should-retry') === 'false';
  let kind: ModelError['kind'] = 'transport';
  if (cause instanceof SyntaxError) kind = 'provider-rejection';
  else if (http?.credentialRejected) kind = 'authentication';
  else if (http) kind = authOrRejectionKind(http.status);
  return new ModelError({
    kind,
    message: cause instanceof Error ? cause.message : fallbackMessage,
    ...(http?.status === undefined ? {} : { status: http.status }),
    ...(http?.requestId == null ? {} : { requestId: http.requestId }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(doNotRetry ? { retryable: false } : {}),
    cause,
  });
}
