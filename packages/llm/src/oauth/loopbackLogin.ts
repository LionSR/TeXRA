/**
 * Browser OAuth sign-in for local clients.
 *
 * Host-neutral Node: binds a local HTTP server on the provider's registered
 * callback port(s), opens the consent URL via an injected `openBrowser`, and
 * waits for the redirect to deliver the authorization code.
 *
 * The server is a scoped resource, the callback wait is a `Deferred` under a timeout, and
 * cancellation is fiber interruption, delivered by the host that runs the
 * program at its own edge. The browser only reports success after the exchange completes.
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';

import { Deferred, Effect, Exit, Option, Result, Schema } from 'effect';

import { toErrorMessage } from '../errors.js';

import type { SubscriptionCallback } from './subscriptionCoordinator.js';

/**
 * How long an interactive browser sign-in may take before the host stops
 * waiting for the callback (10 minutes). Generous on purpose: an OAuth
 * round-trip with 2FA and account switching outlasts a couple of minutes, and
 * each flow is user-cancellable, so a long deadline only delays the failure
 * message for attempts nobody is waiting on.
 *
 * Device-code flows do not use this: RFC 8628 makes the server's `expires_in`
 * authoritative there.
 */
const AUTH_CALLBACK_TIMEOUT = '10 minutes';

/**
 * The loopback route could never be established — the registered callback
 * port(s) could not be bound, or the host could not reach a browser at all.
 * Distinct from every other sign-in failure because nothing was asked of the
 * user yet: a host with a device-code transport can retry on that instead.
 */
export class LoopbackTransportUnavailableError extends Schema.TaggedError<LoopbackTransportUnavailableError>()(
  'LoopbackTransportUnavailableError',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** The browser sign-in was started and delivered no usable code: the
 *  provider reported an error, the callback could not be read, or none
 *  arrived in time. */
export class LoopbackSignInFailed extends Schema.TaggedError<LoopbackSignInFailed>()(
  'LoopbackSignInFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** Keep the authorization query out of browser history and referrers. */
function respond(
  res: http.ServerResponse,
  provider: string,
  success: boolean,
): void {
  const title = success
    ? 'Connected to ' +
      provider
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
    : 'Connection incomplete';
  const nonce = randomBytes(16).toString('base64');
  res.writeHead(success ? 200 : 400, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
  });
  res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><script nonce="${nonce}">history.replaceState(null,"",location.pathname)</script>
<style nonce="${nonce}">
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
body{display:grid;place-items:center;min-height:90vh;margin:0;text-align:center}
main{padding:2rem} svg{width:3.25rem;color:${success ? 'light-dark(#247651,#65d19e)' : 'light-dark(#aa5a15,#ffc478)'}}
h1{font-size:clamp(1.5rem,4vw,2rem);font-weight:600;letter-spacing:-.03em;margin:1rem 0 .4rem}
p{margin:0;color:light-dark(#556070,#b7c1d0)}
</style></head>
<body><main><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="21"/><path d="${success ? 'M14 24l7 7 13-14' : 'M24 13v13m0 8v.1'}"/></svg>
<h1>${title}</h1><p>${success ? 'You can close this tab and return to the app.' : 'Return to the app and try connecting again.'}</p>
</main></body></html>`);
}

/** One bind attempt; succeeds with undefined when the port is unavailable.
 *  Port 0 asks the system for a free one. */
function listenAttempt(port: number): Effect.Effect<http.Server | undefined> {
  // Non-failing: the registration below resumes on `listening` or on `error`,
  // and `listen` reports a bind failure through that `error` listener rather
  // than throwing (every caller passes a fixed, in-range port or 0).
  return Effect.callback<http.Server | undefined>((resume) => {
    const server = http.createServer();
    const onError = () => {
      server.removeListener('listening', onListening);
      server.close();
      resume(Effect.undefined);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resume(Effect.succeed(server));
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

const bindLoopbackServer = Effect.fnUntraced(function* (
  ports: readonly number[],
  displayName: string,
): Effect.fn.Return<
  { server: http.Server; port: number },
  LoopbackTransportUnavailableError
> {
  const bound = yield* Effect.findFirstFilter(ports, (port) =>
    listenAttempt(port).pipe(
      Effect.map((server) => {
        const address = server?.address();
        return server && address !== null && typeof address === 'object'
          ? Result.succeed({ server, port: address.port })
          : Result.failVoid;
      }),
    ),
  );
  if (Option.isSome(bound)) return bound.value;
  const portList = ports.join(' or ');
  return yield* new LoopbackTransportUnavailableError({
    message:
      `Could not bind the ${displayName} sign-in callback on port ${portList}. ` +
      'Close whatever is using them, or use device-code sign-in instead.',
  });
});

/**
 * What one callback request asks the login flow to do. Parsed as a pure
 * decision so the Node `http` request callback — a foreign-runtime edge that
 * cannot return an Effect — only interprets it: the URL parse, the one throw
 * risk, sits in `Result.try`, and every fallible branch is a success value.
 */
type CallbackDecision =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'stale-state' }
  | { readonly kind: 'oauth-error'; readonly error: string }
  | { readonly kind: 'missing-code' }
  | {
      readonly kind: 'code';
      readonly code: string;
      /** The client a registering provider issued, when the callback names one. */
      readonly clientId: string | undefined;
    };

function decideCallback(
  rawUrl: string | undefined,
  base: string,
  callbackPath: string,
  expectedState: string,
): Result.Result<CallbackDecision, LoopbackSignInFailed> {
  return Result.try({
    try: (): CallbackDecision => {
      const url = new URL(rawUrl ?? '', base);
      if (url.pathname !== callbackPath) {
        return { kind: 'not-found' };
      }
      // A stale or foreign callback answers with the error page but keeps
      // the wait open; only a state-matched callback finishes it.
      if (url.searchParams.get('state') !== expectedState) {
        return { kind: 'stale-state' };
      }
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        return { kind: 'oauth-error', error: oauthError };
      }
      const authCode = url.searchParams.get('code');
      if (!authCode) {
        return { kind: 'missing-code' };
      }
      return {
        kind: 'code',
        code: authCode,
        clientId: url.searchParams.get('client_id') ?? undefined,
      };
    },
    catch: (cause) =>
      new LoopbackSignInFailed({
        message: `Unreadable OAuth callback URL: ${toErrorMessage(cause)}`,
        cause,
      }),
  });
}

/**
 * The loopback sign-in flow end to end: bind, open the browser, wait for the
 * callback, and exchange its code.
 */
export function loginWithLoopback<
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
> {
  const { authorize, exchange, openBrowser, loopback } = options;
  const { ports, callbackPath, displayName } = loopback;
  // Everything the sign-in starts lives in its scope: the server, the
  // callback handler and the browser launcher, so interrupting the sign-in
  // closes the presenter with it, and a launch failure is the sign-in's.
  return Effect.scoped(
    Effect.gen(function* () {
      const { server, port } = yield* Effect.acquireRelease(
        bindLoopbackServer(ports, displayName),
        (bound) =>
          Effect.sync(() => {
            bound.server.close();
          }),
      );
      const request = yield* authorize(port);
      const code = yield* Deferred.make<
        { callback: SubscriptionCallback; response: http.ServerResponse },
        LoopbackSignInFailed
      >();

      const onRequest = (
        req: http.IncomingMessage,
        res: http.ServerResponse,
      ): void => {
        const decision = decideCallback(
          req.url,
          `http://127.0.0.1:${port}`,
          callbackPath,
          request.state,
        );
        if (Result.isFailure(decision)) {
          res.statusCode = 500;
          res.end('Internal error');
          Deferred.doneUnsafe(code, Effect.fail(decision.failure));
          return;
        }
        switch (decision.success.kind) {
          case 'not-found':
            res.statusCode = 404;
            res.end('Not found');
            return;
          case 'stale-state':
          case 'missing-code':
            respond(res, displayName, false);
            return;
          case 'oauth-error':
            respond(res, displayName, false);
            Deferred.doneUnsafe(
              code,
              Effect.fail(
                new LoopbackSignInFailed({
                  message: `${displayName} sign-in failed: ${decision.success.error}`,
                }),
              ),
            );
            return;
          case 'code':
            if (
              !Deferred.doneUnsafe(
                code,
                Effect.succeed({
                  callback: {
                    code: decision.success.code,
                    clientId: decision.success.clientId,
                  },
                  response: res,
                }),
              )
            )
              respond(res, displayName, false);
            return;
        }
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => server.on('request', onRequest)),
        () =>
          Effect.sync(() => {
            server.off('request', onRequest);
          }),
      );

      // A browser launcher can stay open until the callback has answered.
      // Complete the exchange before telling the browser it succeeded.
      const finish = Deferred.await(code).pipe(
        Effect.timeoutOrElse({
          duration: AUTH_CALLBACK_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new LoopbackSignInFailed({
                message: `Timed out waiting for the ${displayName} sign-in callback.`,
              }),
            ),
        }),
        Effect.flatMap(({ callback, response }) =>
          exchange(request, callback).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() =>
                respond(response, displayName, Exit.isSuccess(exit)),
              ),
            ),
          ),
        ),
      );
      const [, session] = yield* Effect.all(
        [openBrowser(request.url), finish],
        { concurrency: 2 },
      );
      return session;
    }),
  );
}
