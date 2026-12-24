/**
 * The host-neutral bridge owner of a session's webview ports: one
 * `RpcServer` of the session's procedures (`SessionRpcs`) per attached
 * port. The extension attaches its sidebar webview and its editor tab as
 * two ports, the desktop attaches its renderer per open project. Each port
 * reads the transcripts it names. The host shares its own snapshot with
 * every port.
 *
 * Each attachment has its own scope. Closing either the host surface
 * or the bridge closes its RPC server, watch and recording. A replacement
 * waits for the previous attachment at its placement to finish closing.
 * A request's work runs in the bridge's set of requests, so a stop or decision
 * sent just before a tab closes still completes: closing the bridge waits
 * for the requests in flight, up to the session's close deadline, then
 * interrupts what still hangs. A launch answers once its run is started, so
 * nothing here waits for a run to end. An answer whose port is gone is
 * dropped.
 *
 * A handler that dies is answered `Internal` under a reference the host log
 * carries the cause under: the surface hears that it failed, never the
 * text (`rpc` would send a defect's text). A message `rpc` cannot read it
 * answers itself, under the request's id.
 */

import {
  Cause,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Queue,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from 'effect';
import { RpcServer } from 'effect/rpc';

import { type Session } from '@texra-ai/worldline';
import {
  SESSION_CLOSE_DEADLINE_MS,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import {
  ClientEnvelopeSchema,
  SessionRpcs,
  type HostOutcome,
  type HostSurfaceAction,
  type SessionWire,
} from '@texra/shared/session/sessionFrames';
import { serveOverMessages } from '@texra/shared/rpcOverMessages';
import type { SessionSubscription } from '@texra-ai/worldline/transcript';
import { Cancelled } from '@texra-ai/worldline/schemas';
import type { ProcessServices } from '@texra-ai/worldline/host';
import {
  hostAnswer,
  type HostCommandFailure,
} from '@texra/controllers/session/hostCallFailure';
import {
  answerDefect,
  type BridgeError,
} from '@texra/shared/session/bridgeErrors';

const CHANNEL = 'SessionBridge';

/** Host actions a port holds that its surface has not taken yet. A surface
 *  that has not read this many is not showing (a sidebar VS Code never
 *  loaded), so the oldest go first: the newest are the ones still meant. */
const HELD_ACTIONS = 64;

interface SessionBridgeOptions {
  /** The session this bridge frames and requests through. */
  readonly session: Session;
  /** The host snapshot every port frames, which the host's producers
   *  write. */
  readonly host: Stream.Stream<HostSnapshot>;
  /** The host's capabilities, performed on the surface's behalf, as
   *  one program per request over the process services `attach` ran with.
   *  A handler cancels with `Cancelled` or refuses with `Unavailable` or
   *  `Rejected`; a capability's `HostFailed` is answered as a rejection in
   *  its words, and anything else it fails or dies with is a defect, logged
   *  here and answered `Internal` (`hostAnswer`). The channel is
   *  {@link HostCommandFailure}: each host lifts a Promise-faced capability
   *  once, under the member's name, so every case fails with a tag and a
   *  bare rejection value can no longer reach this channel. */
  readonly handleHostCommand: (
    request: HostCommand,
    owner: Scope.Scope,
  ) => Effect.Effect<HostOutcome, HostCommandFailure, ProcessServices>;
}

/** One attached transport port: the host posts `send`'s messages to it. */
interface SessionPort {
  readonly id: string;
  readonly send: (message: SessionWire) => void;
}

/**
 * `work` for as long as the attachment that asked for it lasts (its scope,
 * `owner`): closing the attachment interrupts the work, and the work fails
 * `Cancelled`, as it does when the attachment had already closed. A
 * recording, a page drawn in one view: what a view started ends with it.
 */
export const whileAttached =
  (owner: Scope.Scope) =>
  <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E | Cancelled, R> =>
    Effect.gen(function* () {
      const exit = yield* Fiber.await(
        yield* Effect.forkIn(work, owner, { startImmediately: true }),
      );
      if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause))
        return yield* new Cancelled();
      return yield* exit;
    });

/** What the bridge gives a host per attached port. */
export interface AttachedPort {
  /** The listeners and page render live only while this attachment does. */
  readonly scope: Scope.Scope;
  /** One message from the port, unparsed. */
  readonly receive: (message: unknown) => Effect.Effect<void>;
  /** One host action for this port alone (the composer's Send, the
   *  drawer), held until the port's surface takes it. */
  readonly surfaceAction: (action: HostSurfaceAction) => void;
}

/** Expected rejection when a host attaches after the bridge has closed. */
class SessionBridgeClosedError extends Schema.TaggedError<SessionBridgeClosedError>()(
  'SessionBridgeClosedError',
  {},
) {
  override get message(): string {
    return 'SessionBridge is closed; cannot attach a port';
  }
}

/** One placement lasts for the bridge's lifetime: the sidebar and editor
 * of an extension window, or the renderer of a desktop project. */
interface Placement {
  readonly lock: Semaphore.Semaphore;
  current?: AttachedPort & { readonly scope: Scope.Closeable };
}

const closeCurrent = (slot: Placement) =>
  Effect.suspend(() =>
    slot.current ? Scope.close(slot.current.scope, Exit.void) : Effect.void,
  );

export class SessionBridge {
  /** The bridge in the caller's scope: the host holds that scope and closes
   *  it when the window it serves goes away. */
  static make(
    options: SessionBridgeOptions,
  ): Effect.Effect<SessionBridge, never, Scope.Scope> {
    return Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const requests = yield* FiberSet.make<unknown, never>();
      // Added after the set, so it runs first: a close waits for the
      // requests in flight, up to the session's close deadline, before the
      // set interrupts what is still running.
      yield* Effect.addFinalizer(() =>
        FiberSet.awaitEmpty(requests).pipe(
          Effect.timeoutOption(SESSION_CLOSE_DEADLINE_MS),
          Effect.asVoid,
        ),
      );
      const bridge = new SessionBridge(options, scope, requests);
      // A host can already be closing its attachment. Wait for its cleanup
      // before releasing the bridge, even when Scope.close has begun.
      yield* Effect.addFinalizer(() =>
        Effect.forEach(
          bridge.placements.values(),
          (slot) => slot.lock.withPermit(closeCurrent(slot)),
          { concurrency: 'unbounded', discard: true },
        ),
      );
      return bridge;
    });
  }

  /** The session key on every message: the session's storage root. */
  readonly key: string;
  private readonly placements = new Map<string, Placement>();
  /** The port the person last sent a command from. */
  private lastCommanded?: string;

  private readonly options: SessionBridgeOptions;
  private readonly scope: Scope.Scope;
  /** The requests in flight, which the bridge's close waits for. */
  private readonly requests: FiberSet.FiberSet<unknown, never>;
  private constructor(
    options: SessionBridgeOptions,
    scope: Scope.Scope,
    requests: FiberSet.FiberSet<unknown, never>,
  ) {
    this.options = options;
    this.scope = scope;
    this.requests = requests;
    this.key = options.session.roots.storage;
  }

  /** The host acting on surface-owned state: every attached port
   *  applies it, so the sidebar and the editor tab follow together. */
  surfaceAction(action: HostSurfaceAction): void {
    for (const port of this.attached()) port.surfaceAction(action);
  }

  /** The ports attached now, the one the person last sent a command from
   *  first. */
  attached(): readonly AttachedPort[] {
    const last = this.placements.get(this.lastCommanded ?? '');
    return [...new Set([last, ...this.placements.values()])].flatMap(
      (slot) => slot?.current ?? [],
    );
  }

  /** Attach for the caller's scope. A disposed view waiting for its turn
   * never starts a server or replaces a later view. */
  readonly attach = Effect.fn('SessionBridge.attach')(
    { self: this },
    function* (
      port: SessionPort,
    ): Effect.fn.Return<
      AttachedPort,
      SessionBridgeClosedError,
      Scope.Scope | ProcessServices
    > {
      const owner = yield* Effect.scope;
      const slot = this.placements.get(port.id) ?? {
        lock: Semaphore.makeUnsafe(1),
      };
      this.placements.set(port.id, slot);
      return yield* Effect.acquireRelease(
        slot.lock.withPermit(
          Effect.acquireUseRelease(
            Scope.make(),
            (scope) => this.install(port, slot, owner, scope),
            (scope, exit) =>
              Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void,
          ),
        ),
        (attached) =>
          slot.lock.withPermit(Scope.close(attached.scope, Exit.void)),
        { interruptible: true },
      );
    },
  );

  private readonly install = Effect.fnUntraced(
    { self: this },
    function* (
      port: SessionPort,
      slot: Placement,
      owner: Scope.Scope,
      scope: Scope.Closeable,
    ) {
      const closed = () =>
        this.scope.state._tag === 'Closed' || owner.state._tag === 'Closed';
      if (closed()) return yield* new SessionBridgeClosedError();
      yield* closeCurrent(slot);
      if (closed()) return yield* new SessionBridgeClosedError();
      const actions = yield* Queue.sliding<HostSurfaceAction>(HELD_ACTIONS);
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          delete slot.current;
        }),
      );
      const { protocol, receive } = yield* serveOverMessages(
        (client, message) =>
          Effect.sync(() => {
            if (scope.state._tag !== 'Closed')
              port.send({ session: this.key, client, message });
          }),
      );
      yield* RpcServer.make(SessionRpcs).pipe(
        Effect.provide(
          SessionRpcs.toLayer(this.handlers(port.id, scope, actions)),
        ),
        Effect.provideService(RpcServer.Protocol, protocol),
        Effect.forkIn(scope),
      );
      if (closed()) return yield* new SessionBridgeClosedError();
      slot.current = {
        scope,
        receive: (message) =>
          Effect.suspend(() => {
            if (scope.state._tag === 'Closed') return Effect.void;
            const parsed =
              Schema.decodeUnknownResult(ClientEnvelopeSchema)(message);
            if (!Result.isSuccess(parsed))
              return Effect.logWarning(
                `Unparseable message from port ${port.id}: ${parsed.failure.message}`,
              ).pipe(withLogChannel(CHANNEL));
            const envelope = parsed.success;
            if (envelope.session !== this.key)
              return Effect.logWarning(
                `Port ${port.id} addressed session ${envelope.session}; this session is ${this.key}`,
              ).pipe(withLogChannel(CHANNEL));
            return receive(envelope.client, envelope.message);
          }),
        surfaceAction: (action) => {
          if (scope.state._tag !== 'Closed') Queue.offerUnsafe(actions, action);
        },
      };
      return slot.current;
    },
  );

  /** The procedures one port is served. */
  private handlers(
    port: string,
    owner: Scope.Scope,
    actions: Queue.Queue<HostSurfaceAction>,
  ) {
    const { session, host, handleHostCommand } = this.options;
    return {
      'session.frames': (subscribe: SessionSubscription) =>
        session.view
          .watch(subscribe)
          .pipe(endLogged(`Transcript frames for port ${port} stopped`)),
      'session.host': () =>
        host.pipe(endLogged(`The host snapshot for port ${port} stopped`)),
      'session.actions': () => Stream.fromQueue(actions),
      'session.request': ({
        request,
      }: {
        readonly request: Parameters<Session['request']>[0];
      }) => {
        this.lastCommanded = port;
        return this.answer(port, session.request(request));
      },
      'host.request': ({ request }: { readonly request: HostCommand }) =>
        this.answer(
          port,
          handleHostCommand(request, owner).pipe(
            Effect.catch(hostAnswer),
            withLogChannel(CHANNEL),
          ),
        ),
    };
  }

  /**
   * One request's work, run in the bridge's set of requests so that it
   * finishes even when its caller is interrupted or its port closes; the
   * handler only waits for it. A defect has its cause logged here and is
   * answered `Internal`.
   */
  private answer<A, R>(
    port: string,
    work: Effect.Effect<A, BridgeError, R>,
  ): Effect.Effect<A, BridgeError, R> {
    return FiberSet.run(
      this.requests,
      Effect.exit(
        work.pipe(
          Effect.catchDefect((defect) =>
            answerDefect(`Port ${port}'s request`)(defect).pipe(
              withLogChannel(CHANNEL),
            ),
          ),
        ),
      ),
    ).pipe(Effect.flatMap(Fiber.join), Effect.flatten);
  }
}

/** A stream served to a port that ends, logged, where it would fail: a
 *  defect would end every call of the port's connection, and nothing on the
 *  surface can act on it. */
const endLogged =
  (message: string) =>
  <A>(stream: Stream.Stream<A>): Stream.Stream<A> =>
    stream.pipe(
      Stream.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Stream.failCause(cause)
          : Stream.fromEffectDrain(
              Effect.logError(message, cause).pipe(withLogChannel(CHANNEL)),
            ),
      ),
    );
