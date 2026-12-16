/** The renderer's RPC client, transcript selection and live records share
 * the scope of one open project in this window. */

// Third-party imports
import { signal } from '@lit-labs/signals';
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  type ManagedRuntime,
  Scope,
  Stream,
} from 'effect';
import { RpcClient, type RpcClientError } from 'effect/rpc';

// Local imports - session channel
import {
  Rejected,
  toErrorMessage,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { openSessionView } from '@texra-ai/worldline/transcript';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import {
  SessionRpcs,
  type HostSurfaceAction,
  type LocalSessionClient,
  type SessionWire,
} from '@texra/shared/session/sessionFrames';
import {
  commandFromView,
  type SurfaceAction,
  type SurfaceCommand,
} from '@texra/shared/session/surface';
import { readIntoSignal } from '@texra/shared/signals';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import { Invalid, type BridgeError } from '@texra/shared/session/bridgeErrors';

/** A session in another process sends messages. A page with its own data
 *  can answer those same procedures directly, as effects and streams. */
export type SessionSource =
  | { readonly post: (message: SessionWire) => void }
  | { readonly client: LocalSessionClient };

/** The host's action or a notice that its transcript could not be read. */
export type WireSurfaceAction =
  | HostSurfaceAction
  | Extract<SurfaceAction, { kind: 'reportError' }>;

const unanswered = (cause: unknown) =>
  new Invalid({
    reason: `The host could not answer this request: ${toErrorMessage(cause)}`,
  });

/** Bind each request to the client that took it. A closed client's calls
 * are interrupted even when a new one has opened under the same key. */
function call<A>(
  request: Effect.Effect<A, BridgeError | RpcClientError.RpcClientError>,
): Effect.Effect<A, BridgeError> {
  return request.pipe(
    Effect.catchTag('RpcClientError', (error) =>
      Effect.fail(unanswered(error)),
    ),
    Effect.catchDefect((defect) => Effect.fail(unanswered(defect))),
  );
}

/** Open the client for one project and hold its readers until the owner closes. */
export function connectSession(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  session: string,
  selected: RunId | null,
  source: SessionSource,
  act: (action: WireSurfaceAction) => void,
) {
  const scope = Scope.makeUnsafe();
  const options = { onFiberStart: Fiber.runIn(scope) };
  return runtime.runSync(
    Effect.gen(function* () {
      const { client, wire } =
        'client' in source
          ? { client: source.client, wire: undefined }
          : yield* Effect.gen(function* () {
              const id = crypto.randomUUID();
              const { protocol, receive } = yield* callOverMessages((message) =>
                Effect.sync(() =>
                  source.post({ session, client: id, message }),
                ),
              );
              const client = yield* RpcClient.make(SessionRpcs).pipe(
                Effect.provideService(RpcClient.Protocol, protocol),
              );
              return { client, wire: { id, receive } };
            });

      // Closing a port ends its streams. A failure is a host defect, and a
      // malformed frame also leaves a gap the reader needs to know about.
      const logged =
        (what: 'actions' | 'snapshot' | 'frames') =>
        <A, E>(stream: Stream.Stream<A, E>): Stream.Stream<A> =>
          stream.pipe(
            Stream.catchCause((cause) => {
              if (Cause.hasFails(cause) || Cause.hasDies(cause)) {
                console.error(`[progress] the host's ${what} stopped`, cause);
                if (what === 'frames')
                  act({
                    kind: 'reportError',
                    reason:
                      'The host sent a malformed update, so this transcript may be incomplete. Reopen the view to reload it.',
                  });
              }
              return Stream.empty;
            }),
          );
      const view = yield* openSessionView((subscribe) =>
        client['session.frames'](subscribe).pipe(logged('frames')),
      );
      const shell = yield* view.subscribe(selected === null ? [] : [selected]);
      const view$ = signal(view.current());
      const host$ = signal<HostSnapshot | null>(null);
      return {
        wire,
        view$,
        host$,
        shell,
        follow: Effect.all(
          [
            readIntoSignal(view$, view.changes),
            readIntoSignal(
              host$,
              client['session.host']().pipe(logged('snapshot')),
            ),
            client['session.actions']().pipe(
              logged('actions'),
              Stream.runForEach((action) => Effect.sync(() => act(action))),
            ),
          ],
          { concurrency: 'unbounded', discard: true },
        ),
        run(program: Effect.Effect<void>) {
          runtime.runFork(program, options);
        },
        disconnect() {
          runtime.runFork(Scope.close(scope, Exit.void));
        },
        runtimeRequest: (command: SurfaceCommand) => {
          const request = commandFromView(view$.get(), command);
          return request instanceof Rejected
            ? Effect.fail(request)
            : call(client['session.request']({ request }));
        },
        hostRequest(request: HostCommand, timeoutMs?: number) {
          const asked = call(client['host.request']({ request }));
          return timeoutMs === undefined
            ? asked
            : asked.pipe(
                Effect.timeoutOrElse({
                  duration: timeoutMs,
                  orElse: () =>
                    Effect.fail(
                      new Rejected({
                        reason: 'The host did not answer in time.',
                      }),
                    ),
                }),
              );
        },
      };
    }).pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    ),
  );
}

export type SessionConnection = ReturnType<typeof connectSession>;
