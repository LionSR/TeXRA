# `@texra-ai/llm/node`

<!-- Generated from `packages/llm/src/node.ts` by `npm run docgen`; do not edit. -->

Node.js entry of `@texra-ai/llm`: binding a catalog model to its wire
protocol (`bindModel`) and running subscription OAuth sign-in flows.

> **Guide:** Read [Model Layer (`@texra-ai/llm`)](/api/model-layer) for a
> complete `selectModel` $\to$ `bindModel` $\to$ `prepareTurn` $\to$
> `streamTurn` example.

### Key exports by role

- **Protocol binding**: [`bindModel`](#bindmodel), [`BindSpec`](#bindspec),
  [`Binding`](#binding) dynamically load only the requested protocol
  (`anthropic-messages`, `openai-responses`, `google-interactions`), manage
  scoped connections and file uploads in the caller's `Scope`, and classify
  provider failures into `ModelError`.
- **Subscription sign-in (`chatgpt`, `xai`)**: each subscription's
  account, keyed by its route
  ([`SubscriptionAccounts`](#subscriptionaccounts)), which runs its own
  browser and (Grok's) device-code sign-in.
- **Provider endpoints outside a turn**: how each plan states its quota
  ([`PLAN_QUOTA_SOURCES`](#plan_quota_sources)), read at its endpoint
  ([`fetchPlanUsage`](#fetchplanusage)) or off a reply's headers
  ([`replyPlanUsage`](#replyplanusage)), and
  [`transcribeAudio`](#transcribeaudio) a recording's text.

## Binding

A bound model and the facts its configuration fixed.

```ts
interface Binding {
  readonly model: Model;
  readonly origin: ModelOrigin;
  /**
   * The config the model runs and bills with on its route: its window, its
   * prices, and the media its route carries (`capabilities`).
   */
  readonly config: ModelConfig;
  /** The route the binding bills through. */
  readonly billing: BillingRoute;
  /** The output limit a turn takes unless it asks for less; null where the route takes none. */
  readonly maxOutputTokens: number | null;
  readonly serviceTier: 'fast' | null;
  /** The route takes a tool choice naming one function. */
  readonly forcedToolChoice: boolean;
  /** The route accepts a stored continuation on the next request. */
  readonly acceptsContinuation: boolean;
}
```

## bindModel

Bind one model. The vendor rules and the failure verdicts load on demand,
like the protocol modules. The connection, and the files the model
uploads, live in the caller's scope: an upload the provider will not
confirm deleted is logged and left to its own expiry.

```ts
const bindModel: (spec: BindSpec) => Effect<Binding, ModelError, Scope>
```

## BindSpec

One model on one decided route, and what the caller asks of it. The
protocol is the model's provider's, and the route fixes the config it runs
(`routeConfig`), the endpoint it sends to, the credential scope stamped on
its origin and the plan it bills.

```ts
interface BindSpec {
  /** The llm-zoo entry, before its route's overrides. */
  readonly model: ModelConfig;
  readonly route: CredentialRoute;
  /**
   * The token the binding sends: an API key (or any bearer token the
   * endpoint takes as one), or a subscription plan's session token. Which
   * plan's request rules apply is the route's `plan`.
   */
  readonly bearer: string | SessionToken;
  /** The app the requests are sent for (a ChatGPT plan's tools sit in its namespace). */
  readonly client: ClientIdentity;
  /** Each option has a default; the booleans default to `false`. */
  readonly options?: {
    /** The output ceiling, before the model's own rules; the catalog's by default. */
    readonly maxOutputTokens?: number;
    /** The sampling temperature where the model takes one; the provider's own by default. */
    readonly temperature?: number;
    /** The model's default reasoning (`chooseReasoning`) unless given. */
    readonly reasoning?: ReasoningChoice;
    /** Google keeps the conversation server-side. */
    readonly serverState?: boolean;
    /** OpenAI's fast service tier, where the model offers it. */
    readonly fastTier?: boolean;
    /** The caller would serve Responses over its WebSocket. */
    readonly webSocket?: boolean;
    /** The caller gives up the WebSocket where the route takes background work. */
    readonly background?: boolean;
    /** The fetch every HTTP request goes through. */
    readonly fetch?: typeof fetch;
  };
}
```

## ChatgptModel

A model the signed-in ChatGPT account can choose on the Responses API.

```ts
interface ChatgptModel {
  readonly slug: string;
  readonly label: string;
}
```

## ChatgptSession

A stored ChatGPT session.

```ts
type ChatgptSession = typeof ChatgptSessionSchema.Type;
```

## ClientIdentity

The app llm signs in and sends for, as the providers name it. llm has no
default: the app supplies its own.

```ts
interface ClientIdentity {
  /** What OpenAI shows the person for the client a ChatGPT sign-in registers. */
  readonly name: string;
  /**
   * A lowercase token: xAI's sign-in referrer, and the namespace a ChatGPT
   * plan's function tools sit in.
   */
  readonly id: string;
}
```

## codexCliPlanUsage

The ChatGPT plan's windows as the Codex CLI at `binary` reads them for
the account it is signed in to (`codex app-server`,
`account/rateLimits/read`), with that account's id and email: the same
`primary` and `secondary` windows a reply's headers name. Codex makes the
request with its own sign-in; nothing of `client` but its name is sent.
Undefined when it is signed out, names no window, or does not answer in
time. Fails when `binary` cannot start. Only a real executable can be
spawned, so on Windows an npm shim is not one.

```ts
const codexCliPlanUsage: (binary: string, client: ClientIdentity) => Effect<undefined | { accountId: null | string | undefined; email: string | undefined; windows: PlanUsageWindow[]; }, PlatformError, ChildProcessSpawner>
```

## EndpointPlanRoute

A plan with a quota endpoint.

```ts
type EndpointPlanRoute = {
  [K in PlanRoute]: (typeof PLAN_QUOTA_SOURCES)[K] extends 'endpoint'
    ? K
    : never;
}[PlanRoute];
```

## fetchPlanUsage

Fetch and read a plan's usage at its quota endpoint with its API key, on
the platform `region` names.

```ts
function fetchPlanUsage(
  route: EndpointPlanRoute,
  region: ProviderRegion,
  apiKey: Redacted.Redacted<string>,
): Effect.Effect<
  PlanUsage,
  HttpClientError.HttpClientError | Cause.TimeoutError,
  HttpClient.HttpClient
>
```

## loginWithLoopback

The loopback sign-in flow end to end: bind, open the browser, wait for the
callback, and exchange its code.

```ts
function loginWithLoopback<
  Request extends { readonly url: string; readonly state: string },
  S,
  E = never,
  R = never,
  OpenError = never,
>(options: {
  readonly loopback: {
    readonly displayName: string;
    readonly ports: readonly number[];
    readonly callbackPath: string;
  };
  readonly authorize: (port: number) => Effect.Effect<Request, E, R>;
  readonly exchange: (
    request: Request,
    callback: SubscriptionCallback,
  ) => Effect.Effect<S, E, R>;
  readonly openBrowser: (url: string) => Effect.Effect<void, OpenError>;
}): Effect.Effect<
  S,
  E | OpenError | LoopbackTransportUnavailableError | LoopbackSignInFailed,
  R
>
```

## LoopbackSignInFailed

The browser sign-in was started and delivered no usable code: the
provider reported an error, the callback could not be read, or none
arrived in time.

```ts
class LoopbackSignInFailed extends Schema.TaggedError<LoopbackSignInFailed>()(
  'LoopbackSignInFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
)
```

## LoopbackTransportUnavailableError

The loopback route could never be established — the registered callback
port(s) could not be bound, or the host could not reach a browser at all.
Distinct from every other sign-in failure because nothing was asked of the
user yet: a host with a device-code transport can retry on that instead.

```ts
class LoopbackTransportUnavailableError extends Schema.TaggedError<LoopbackTransportUnavailableError>()(
  'LoopbackTransportUnavailableError',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
)
```

## PLAN_QUOTA_SOURCES

How each plan states its quota: asked at its endpoint with its key, read
off its replies' headers, or nowhere this package reads. A plan added to
`PLAN_ROUTES` does not compile until it says which.

```ts
const PLAN_QUOTA_SOURCES: Readonly<{ readonly 'chatgpt-subscription': "reply"; readonly 'glm-coding-plan-subscription': "endpoint"; readonly 'kimi-code-subscription': "endpoint"; readonly 'xai-subscription': null; }>
```

## PlanUsage

A plan's reported usage. No window means the body named none it reads.

```ts
interface PlanUsage {
  /** The plan's tier as the provider names it, when the body says. */
  readonly planName?: string;
  readonly windows: readonly PlanUsageWindow[];
}
```

## PlanUsageWindow

One quota window of a plan, as a share of its limit.

```ts
interface PlanUsageWindow {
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
```

## ProviderRegion

The platform a two-platform provider's key belongs to.

```ts
type ProviderRegion = keyof RegionalBaseUrl;
```

## ReplyPlanRoute

A plan whose replies state its quota.

```ts
type ReplyPlanRoute = {
  [K in PlanRoute]: (typeof PLAN_QUOTA_SOURCES)[K] extends 'reply' ? K : never;
}[PlanRoute];
```

## replyPlanUsage

The quota windows a reply on `route` states in its headers; `receivedAt`
(epoch milliseconds) dates a reset given as seconds from the reply. Null
when the headers state no window.

```ts
function replyPlanUsage(
  route: ReplyPlanRoute,
  headers: Headers,
  receivedAt: number,
): PlanUsage | null
```

## SessionToken

A subscription session's token, which the caller renews: read before
every request, and, when the provider rejects the one sent (a 401 before
its stored expiry), handed back as `rejected` once, after which the
request goes again on the next `current`. A rejected request was not
billed. The Responses protocol alone takes one.

```ts
interface SessionToken {
  readonly current: Effect.Effect<string, ModelError>;
  readonly rejected: (token: string) => Effect.Effect<void, ModelError>;
}
```

## SubscriptionAccounts

Each subscription's accounts (their stored sessions: status, refresh,
sign-in, switching and sign-out), named by the route that bills it. Built once over the store
that holds the sessions, so every caller of one session shares its lock and
a rotated refresh token is spent once; another store is another set of
accounts, built with it. They sign in as `client`, the app they are built
for, which the binding of a subscription route reads too.

```ts
class SubscriptionAccounts extends Context.Service<
  SubscriptionAccounts,
  {
    readonly 'chatgpt-subscription': SubscriptionCoordinator<ChatgptSession>;
    readonly 'xai-subscription': SubscriptionCoordinator<XaiSession>;
    /** The active account's catalog in OpenAI's order. A missing session
     *  fails like a bind. Non-auth discovery errors return undefined so the
     *  picker can still show the bundled catalog. */
    readonly chatgptModels: Effect.Effect<
      readonly ChatgptModel[] | undefined,
      SubscriptionFailure,
      HttpClient.HttpClient
    >;
    /** The app the accounts sign in as. */
    readonly client: ClientIdentity;
  }
>()('@texra-ai/llm/SubscriptionAccounts')
```

## SubscriptionAccountSession

A session read for use, with the key of the account it belongs to.

```ts
type SubscriptionAccountSession<S extends SubscriptionSession> = S & {
  readonly account: string;
};
```

## SubscriptionAccountStatus

One account a subscription holds on this machine.

```ts
interface SubscriptionAccountStatus {
  /** What `switchTo`, `signOut` and a pinned session read name it by. */
  readonly key: string;
  readonly email?: string | undefined;
  readonly accountId?: string | undefined;
  /** False once it was signed out, or the provider ended its session: it
   *  needs a sign-in, which `signIn…(…, key)` does through its own client. */
  readonly signedIn: boolean;
}
```

## SubscriptionCallback

What a loopback callback delivered: the code, and any client it named.

```ts
interface SubscriptionCallback {
  readonly code: string;
  readonly clientId: string | undefined;
}
```

## SubscriptionCoordinator

One provider's subscription accounts over the caller's secret store: the
accounts signed in on this machine, the active one new work uses, and
each one's session kept fresh. The coordinator runs the provider's
sign-in protocol itself; the caller supplies only the presentation. Every
program fails with a {@link SubscriptionFailure}; a sign-in also with its
transport's own failures.

```ts
interface SubscriptionCoordinator<S extends SubscriptionSession> {
  /** The accounts stored, and the active one. An account whose record
   *  cannot be read is listed as needing a sign-in, with a warning. */
  getStatus(): Effect.Effect<SubscriptionSessionStatus, SubscriptionFailure>;
  /** `account`'s session, or the active account's when omitted, refreshed
   *  when it expires soon. Fails `expired` when there is none, or when the
   *  provider ended it. */
  getFreshSession(
    account?: string,
  ): Effect.Effect<
    SubscriptionAccountSession<S>,
    SubscriptionFailure,
    HttpClient.HttpClient
  >;
  /** Refresh `account` now, while its session still holds `accessToken`:
   *  the provider rejected it before its expiry. */
  refreshRejected(
    account: string,
    accessToken: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient>;
  /** Make `account` the active one; it must be signed in. */
  switchTo(account: string): Effect.Effect<void, SubscriptionFailure>;
  /** End `account`'s session at the provider, then drop its tokens either
   *  way, keeping the account listed as signed out with the client it
   *  registered; a provider that could not confirm the end fails after the
   *  local sign-out. When it was the active account, the first other account
   *  still signed in becomes active, and with none, no account is. */
  signOut(
    account: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient>;
  /** Forget a signed-out `account`, and the client it registered. */
  remove(account: string): Effect.Effect<void, SubscriptionFailure>;
  /**
   * Sign in through a browser: bind the provider's loopback callback, show
   * the consent URL with `openBrowser`, and store the session the callback's
   * code grants as the active account. With `account`, sign in again to that
   * stored account, through the client it registered; a grant for another
   * account is rejected. A callback that cannot be bound fails with
   * {@link LoopbackTransportUnavailableError} before anything is asked of
   * the user, and `openBrowser`'s own failure is the sign-in's; a callback
   * that brings no code is {@link LoopbackSignInFailed}.
   */
  readonly signInWithBrowser: <E>(
    openBrowser: (url: string) => Effect.Effect<void, E>,
    account?: string,
  ) => Effect.Effect<
    SubscriptionAccountSession<S>,
    | E
    | LoopbackTransportUnavailableError
    | LoopbackSignInFailed
    | SubscriptionFailure,
    HttpClient.HttpClient
  >;
  /**
   * Sign in with a one-time device code (RFC 8628): `onPrompt` shows the
   * code, and the session is stored as the active account once the user
   * approves; with `account`, only a grant for that stored account is.
   * Absent where the provider has no device-code sign-in.
   */
  readonly signInWithDeviceCode?: (
    onPrompt: SubscriptionDeviceCodeHandler,
    account?: string,
  ) => Effect.Effect<
    SubscriptionAccountSession<S>,
    SubscriptionFailure,
    HttpClient.HttpClient
  >;
}
```

## SubscriptionDeviceCodeHandler

Renders a {@link SubscriptionDeviceCodePrompt} while the grant polls for
approval.

```ts
type SubscriptionDeviceCodeHandler = (
  prompt: SubscriptionDeviceCodePrompt,
) => Effect.Effect<void>;
```

## SubscriptionDeviceCodePrompt

The device-code prompt a host renders while polling for approval.

```ts
interface SubscriptionDeviceCodePrompt {
  /** The one-time code the user types at the verification URL. */
  readonly userCode: string;
  /** Where the user enters the code. */
  readonly verificationUrl: string;
  /** Prefilled verification URL when the provider supplies one (xAI). */
  readonly verificationUrlComplete?: string;
}
```

## SubscriptionFailure

How reading, refreshing or storing a session fails: the account's own
{@link SubscriptionOAuthError}, or the secret store's {@link SecretsFailed}.

```ts
type SubscriptionFailure = SubscriptionOAuthError | SecretsFailed;
```

## SubscriptionOAuthError

A subscription sign-in or refresh failed; `kind` says what to do next.

```ts
class SubscriptionOAuthError extends Schema.TaggedError<SubscriptionOAuthError>()(
  'SubscriptionOAuthError',
  {
    message: Schema.String,
    kind: SubscriptionOAuthErrorKindSchema,
    status: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
)
```

## SubscriptionSession

Canonical stored session: the persisted base schema's shape (its single
source of truth) plus the two optional identity fields the status read
reports. Providers may add fields via intersection types.

```ts
type SubscriptionSession =
  (typeof SubscriptionSessionBaseSchema)['Type'] & {
    email?: string | undefined;
    accountId?: string | undefined;
  };
```

## SubscriptionSessionStatus

The accounts a subscription holds, and the one new work uses.

```ts
interface SubscriptionSessionStatus {
  readonly accounts: readonly SubscriptionAccountStatus[];
  /** One of `accounts`; absent when none is chosen. */
  readonly active?: SubscriptionAccountStatus | undefined;
}
```

## transcribeAudio

The text of an audio file, from OpenAI's transcription model with an
OpenAI key at `endpoint`. The SDK loads on the first call.

```ts
const transcribeAudio: (audioPath: string, credential: { readonly bearer: string; readonly endpoint: string; }) => Effect<string, ModelError, never>
```

## XaiSession

A stored xAI (Grok) session.

```ts
type XaiSession = typeof XaiSessionSchema.Type;
```
