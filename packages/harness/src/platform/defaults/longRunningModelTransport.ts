/**
 * The HTTP transport for model traffic: the environment's proxy policy
 * (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`) and the long-stream timeouts a
 * streamed model response needs, which undici's defaults (a 300 s body
 * timeout) cut short.
 *
 * Model traffic carries it as a bound fetch: `ModelAccess` hands
 * {@link runModelFetch} to every `packages/llm` model it constructs,
 * so a run gets this transport in any process, the agent package's embedder
 * included, without touching that process's global dispatcher. A host's
 * composition root, which owns its process, also installs the dispatcher
 * globally ({@link installProcessHttpDispatcher}) so the rest of its HTTP
 * traffic follows the same proxy policy. An embedder that supplies its own
 * fetch ({@link ModelFetch}) replaces this transport for every model request.
 */
import { Context, Effect, Option } from 'effect';
// The file, not the package's name: Bun answers `undici` itself, with a stub
// that ignores the dispatcher, and with it the proxy policy, the timeouts and
// `web_fetch`'s check of each address.
import {
  type Dispatcher,
  EnvHttpProxyAgent,
  fetch as undiciFetch,
  setGlobalDispatcher,
} from 'undici/index.js';

import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

/** A streamed reasoning turn may sit silent this long between chunks. */
const MODEL_STREAM_INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
/** A synchronous reasoning turn may take this long before its headers. */
const MODEL_RESPONSE_HEADERS_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Whether this is Cloudflare's runtime, whose `node:tls` refuses every
 * connection undici opens. Told by a global of its own: VS Code's extension
 * host reports an error when `navigator` is read.
 */
const ON_CLOUDFLARE = 'WebSocketPair' in globalThis;

/** The proxy policy of the work in hand, as undici's agent options name it. */
interface ProxyPolicy {
  readonly httpProxy?: string;
  readonly httpsProxy?: string;
  readonly noProxy?: string;
}

/**
 * The undici agents this process's HTTP traffic goes through, by use and
 * proxy policy: built on first use and kept for the process, so a project's
 * runs share its pooled connections.
 */
const HttpAgents = Context.Reference<Map<string, Dispatcher>>(
  '@texra-ai/worldline/HttpAgents',
  { defaultValue: () => new Map() },
);

/**
 * The agent for `use` under the work's proxy policy: the project's `.env`
 * `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` (either case) over the
 * process's, as every other project variable wins. The service holds many
 * projects, so the policy travels with the work rather than through
 * `process.env`; and a process may adopt its person's environment after its
 * first request, so the policy is read each time. `options` are the use's
 * own, the same for every policy.
 */
export const proxyAgent = (
  use: 'model' | 'web' | 'service',
  options: Omit<EnvHttpProxyAgent.Options, keyof ProxyPolicy>,
): Effect.Effect<Dispatcher> =>
  Effect.gen(function* () {
    const agents = yield* HttpAgents;
    const project = yield* ProjectEnvironment;
    // Undici's own order: the lowercase name first.
    const named = (name: string) =>
      project[name.toLowerCase()] ??
      project[name] ??
      process.env[name.toLowerCase()] ??
      process.env[name];
    const proxy: ProxyPolicy = {
      httpProxy: named('HTTP_PROXY'),
      httpsProxy: named('HTTPS_PROXY'),
      noProxy: named('NO_PROXY'),
    };
    const key = JSON.stringify([use, proxy]);
    let agent = agents.get(key);
    if (!agent)
      agents.set(
        key,
        (agent = new EnvHttpProxyAgent({ ...options, ...proxy })),
      );
    return agent;
  });

const MODEL_TIMEOUTS = Object.freeze({
  headersTimeout: MODEL_RESPONSE_HEADERS_TIMEOUT_MS,
  bodyTimeout: MODEL_STREAM_INACTIVITY_TIMEOUT_MS,
});

/**
 * undici's `fetch` under the DOM signature the rest of the codebase speaks,
 * plus undici's `dispatcher` option.
 */
// undici implements the DOM fetch, but its `RequestInfo`, `RequestInit` and
// `Response` typings lag the DOM lib's (a `Headers` iterator without
// `Symbol.dispose`, other `BodyInit` view types), so they are not assignable.
// cast: the same function, under the DOM typings it implements.
const domUndiciFetch = undiciFetch as unknown as (
  input: Parameters<typeof fetch>[0],
  init: RequestInit & { readonly dispatcher: Dispatcher },
) => Promise<Response>;

/** undici's `fetch` through `dispatcher`, as the DOM `fetch` types it. */
export const undiciFetchThrough = (
  dispatcher: Dispatcher,
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Promise<Response> => domUndiciFetch(input, { ...init, dispatcher });

/**
 * The fetch {@link serviceFetch} answers with. It is undici's own
 * `fetch`, not the global one: the global is the runtime's bundled undici
 * (Electron 44 ships 7.x), which rejects a dispatcher built by this
 * package's undici ("invalid onRequestStart method").
 *
 * For the same reason a `Request` reaches it as a foreign object: the SDKs
 * that build one (Google's) construct the runtime's global
 * `Request`, which this undici does not recognize and would stringify to
 * "[object Request]". Its URL, method, headers, body, signal and redirect
 * mode are carried over as an init instead; an explicit `init` still wins.
 * A `Request` body is a stream or null, and only a stream takes `duplex`.
 * The request is held until the fetch finishes: a cloned `Request`'s signal
 * follows its parent only while the clone is alive.
 */
const fetchThrough =
  (dispatcher: Dispatcher): typeof fetch =>
  (input, init) => {
    if (typeof input === 'string' || input instanceof URL)
      return undiciFetchThrough(dispatcher, input, init);
    const request = input;
    return undiciFetchThrough(dispatcher, request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: request.signal,
      redirect: request.redirect,
      ...(request.body !== null && { duplex: 'half' }),
      ...init,
    }).finally(() => request);
  };

/**
 * The fetch for a service the code names (a model provider, a tool's own API):
 * undici's under the work's proxy policy, or on Cloudflare the runtime's, which
 * has no proxy and sets its own timeouts. An address a model chose never takes
 * it, because the runtime's fetch has no resolver to check that address with.
 */
export const serviceFetch = (
  ...agent: Parameters<typeof proxyAgent>
): Effect.Effect<typeof fetch> =>
  ON_CLOUDFLARE
    ? // Called as a plain function: the runtime refuses any other `this`.
      Effect.succeed((input, init) => fetch(input, init))
    : Effect.map(proxyAgent(...agent), fetchThrough);

/**
 * The fetch every model request of the process's runs goes through, when the
 * embedder supplies one: a fake model for a test or an example, a recording
 * or instrumented transport. Merge it beneath `Sessions.layer` (or
 * `processLayer`) with `Layer.provideMerge`, so it stays in the context the
 * runs read; the supplied fetch then owns the proxy policy and the timeouts
 * too. Absent, the harness's own transport carries model traffic:
 * the environment's proxy policy, a project's `.env` proxy over it, and the
 * long-stream timeouts a streamed reasoning turn needs. A service read as an
 * option, not a `Context.Reference`, because that default depends on the
 * run's project.
 */
export class ModelFetch extends Context.Service<ModelFetch, typeof fetch>()(
  '@texra-ai/worldline/ModelFetch',
) {}

/**
 * The model fetch for the run's project: the embedder's {@link ModelFetch},
 * else the process's transport ({@link serviceFetch}).
 */
export const runModelFetch = Effect.gen(function* () {
  const supplied = yield* Effect.serviceOption(ModelFetch);
  if (Option.isSome(supplied)) return supplied.value;
  return yield* serviceFetch('model', MODEL_TIMEOUTS);
});

/** Send the rest of a host process's HTTP, which goes through the global
 *  `fetch`, through its model agent too: once as the process starts, and
 *  again whenever it adopts an environment that may name another proxy. */
export const installProcessHttpDispatcher: Effect.Effect<void> = Effect.map(
  proxyAgent('model', MODEL_TIMEOUTS),
  setGlobalDispatcher,
);
