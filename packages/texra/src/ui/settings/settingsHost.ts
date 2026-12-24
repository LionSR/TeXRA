/**
 * The settings view's client of its host: `state` read into the view's one
 * state signal, the pages the host asks for, and the one way a control asks
 * the host for something, by the procedure's own name and payload
 * (`SettingsRpcs`).
 */
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  ManagedRuntime,
  Result,
  Schema,
  Scope,
  Stream,
} from 'effect';
import { RpcClient, type RpcClientError } from 'effect/rpc';

import {
  viewDiagnosticsLayer,
  withForkFailureReporting,
} from '@texra-ai/worldline/transcript';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import {
  SettingsRpcs,
  SettingsServerEnvelopeSchema,
  type SettingsClientEnvelope,
} from '@texra/shared/settingsView/settingsViewMessages';
import { readIntoSignal } from '@texra/shared/signals';

import {
  hostState,
  selectedSections,
  selectSettingsTarget,
} from './settingsState';

type SettingsClient = RpcClient.FromGroup<
  typeof SettingsRpcs,
  RpcClientError.RpcClientError
>;
type Command = Effect.Effect<void, RpcClientError.RpcClientError>;

const runtime = withForkFailureReporting(
  ManagedRuntime.make(viewDiagnosticsLayer),
);

/** What the connected view asks through; the page holds one settings view. */
let ask: ((command: (host: SettingsClient) => Command) => void) | undefined;

/** Ask the host for something. It shows what came of it, and the next state
 *  says what changed, so nothing here waits for the answer. */
export function askHost(command: (host: SettingsClient) => Command): void {
  ask?.(command);
}

/** Ask the host to open `url` outside the app: the settings view opens no
 *  page itself. */
export function openExternalUrl(url: string): void {
  askHost((host) => host.openExternalUrl({ url }));
}

export interface SettingsConnection {
  /** One message from the host's settings channel, unparsed. */
  receive(raw: unknown): void;
  disconnect(): void;
}

/**
 * Connect the view to the host `post` reaches. State lives at module scope,
 * so what an earlier connection was sent is dropped here; the page on screen
 * is kept.
 */
export function connectSettings(
  post: (message: SettingsClientEnvelope) => void,
): SettingsConnection {
  hostState.set({});
  selectedSections.set({});
  const scope = Scope.makeUnsafe();
  const run = (program: Effect.Effect<void, RpcClientError.RpcClientError>) =>
    void runtime.runFork(program, { onFiberStart: Fiber.runIn(scope) });
  const id = crypto.randomUUID();
  const { client, receive } = runtime.runSync(
    Effect.gen(function* () {
      const { protocol, receive } = yield* callOverMessages((message) =>
        Effect.sync(() => post({ client: id, message })),
      );
      const client = yield* RpcClient.make(SettingsRpcs).pipe(
        Effect.provideService(RpcClient.Protocol, protocol),
      );
      return { client, receive };
    }).pipe(Scope.provide(scope)),
  );
  const connected: typeof ask = (command) => run(command(client));
  ask = connected;
  // A stream ends when the host closes its side; one that fails is a defect.
  const logged = <A, E>(stream: Stream.Stream<A, E>): Stream.Stream<A> =>
    Stream.catchCause(stream, (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Stream.empty
        : Stream.fromEffectDrain(
            Effect.logError('A settings stream stopped', cause),
          ),
    );
  run(readIntoSignal(hostState, logged(client.state())));
  run(
    Stream.runForEach(logged(client.targets()), (target) =>
      Effect.sync(() => selectSettingsTarget(target)),
    ),
  );
  return {
    receive(raw) {
      const parsed = Schema.decodeUnknownResult(SettingsServerEnvelopeSchema)(
        raw,
      );
      if (Result.isFailure(parsed)) {
        console.error('[settings] malformed host message', parsed.failure);
        return;
      }
      // A late answer to an earlier connection has no reader.
      if (parsed.success.client === id) run(receive(parsed.success.message));
    },
    disconnect() {
      if (ask === connected) ask = undefined;
      runtime.runFork(Scope.close(scope, Exit.void));
    },
  };
}
