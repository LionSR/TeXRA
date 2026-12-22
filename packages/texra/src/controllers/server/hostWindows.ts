/**
 * The windows attached to this process, and the one presentation surface it
 * gives each session they serve: a run that asks for a host capability (a
 * file's diagnostics, an inline criticism, a PDF to open, a notice) is
 * answered by a window of that session's project. The service's windows
 * attach over its socket; a window of a session this process opened attaches
 * in-process (`attachLocal`), its calls carried as values, never encoded.
 *
 * A call goes only to a window of the session's project: among those that
 * offer the capability, the one focused last. A call that waits for its
 * answer fails, typed, when that window detaches or does not answer in
 * time; nothing waits forever. A session holds the surface while a window of
 * it is attached: with none, a capability is absent, as it is in a headless
 * process, a notice waits for the next window when it asks to, and the
 * process says so once each time the project's last window goes. Nothing is
 * kept beyond the attachments themselves, and a call's answer reaches the
 * run's history only through the tool result that used it.
 */
import { type PresentationEventHandlers } from '@texra-ai/worldline/host';
import { isPathWithin } from '@texra-ai/worldline/node';
import type { RunId } from '@texra-ai/worldline/schemas';

import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Equal,
  Iterable,
  Layer,
  Queue,
  RcMap,
  Stream,
} from 'effect';
import {
  RpcClient,
  RpcTest,
  type RpcClientError,
  type RpcMessage,
} from 'effect/rpc';

import {
  DiagnosticsReadFailed,
  PdfOpenFailed,
  editorRegistry,
  type EditorCapabilities,
} from '@texra/tools/editorHost';
import type { CoordinateRequestSchema } from '@texra/tools/CoordinateTool';

import {
  ASKED_WITHIN,
  WindowRpcs,
  HostCallFailed,
  type HostCapability,
  type HostAttachFrame,
  type Notice,
} from './hostCalls';
import { logFailure, withLogChannel } from '@texra-ai/worldline/plugins';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import { BOT_REVIEW_WINDOW } from '@texra/shared/session/botReview';
import { capabilitiesOf, windowHandlers, type WindowHost } from './windowHost';
import type { Session, SessionHost } from '@texra-ai/worldline';

const CHANNEL = 'service';

/** Each runtime notice as the window call that carries it. */
const NOTICE_OF: PresentationEventHandlers<Notice> = {
  requestShowInstruction: (payload) => ({
    event: 'requestShowInstruction',
    payload,
  }),
  requestShowError: (payload) => ({ event: 'requestShowError', payload }),
};

/** Calls the service has sent a window that its stream has not carried
 *  yet: a run that calls past them waits until the window reads. */
const CALLS_AHEAD = 64;

/** The service's client of one window's `WindowRpcs`. */
type WindowCalls = RpcClient.FromGroup<
  typeof WindowRpcs,
  RpcClientError.RpcClientError
>;

interface Window {
  readonly id: string;
  /** The session key of the window's project: its storage root. */
  readonly key: string;
  /** The project folder, as the notices name it. */
  readonly project: string;
  readonly capabilities: ReadonlySet<HostCapability>;
  /** Project management and its confirmation belong to the calling
   *  conversation, even when another terminal has focus. */
  readonly controls: (runId: RunId) => boolean;
  focusedAt: number;
  readonly calls: WindowCalls;
  /** One reply of a service window to its client here; a window of this
   *  process answers its client directly and has none. */
  readonly reply?: (
    message: RpcMessage.FromServerEncoded,
  ) => Effect.Effect<void>;
}

/** The project folder a session holds, or its store for a session with
 *  no folder. */
const projectOf = (session: Session): string =>
  session.roots.workspace ?? session.roots.storage;

/**
 * The windows attached to this process, the calls they owe an answer, and
 * what each project's windows offer its runs' editor tools (`editors`): the
 * one record of the attachments. A composition makes it before its plugins,
 * which read `editors`, and serves {@link HostWindows} over it.
 */
export const makeWindowTable = () => {
  const windows = new Map<string, Window>();

  /** The window a call of `key`'s project goes to. */
  const target = (key: string, capability: HostCapability, runId?: RunId) => {
    let focused: Window | undefined;
    for (const window of windows.values()) {
      if (window.key !== key || !window.capabilities.has(capability)) continue;
      if (runId !== undefined && !window.controls(runId)) continue;
      if (focused === undefined || window.focusedAt > focused.focusedAt)
        focused = window;
    }
    return focused;
  };
  const offers = (key: string, capability: HostCapability) =>
    target(key, capability) !== undefined;

  /** Send a call nothing waits on past the window having it: the window
   *  carries it out and says itself when it could not. A window that went
   *  first has it nowhere, which only its log here says. */
  const tell = (
    told: Effect.Effect<void, RpcClientError.RpcClientError>,
  ): Effect.Effect<void> =>
    told.pipe(
      Effect.catchCause(
        logFailure(CHANNEL, 'A TeXRA window did not take a host call'),
      ),
    );

  /** Detaching the window closes its client and ends outstanding calls. */
  const ask = <A>(
    key: string,
    request:
      | Exclude<keyof typeof ASKED_WITHIN, 'coordinate'>
      | typeof CoordinateRequestSchema.fields.input.Type,
    call: (
      calls: WindowCalls,
    ) => Effect.Effect<A, HostCallFailed | RpcClientError.RpcClientError>,
    runId?: RunId,
  ): Effect.Effect<A, HostCallFailed> =>
    Effect.suspend(() => {
      const isCoordinate = typeof request !== 'string';
      const kind: keyof typeof ASKED_WITHIN = isCoordinate
        ? 'coordinate'
        : request;
      const capability: HostCapability =
        isCoordinate && request.tool === 'slack' ? 'slack' : kind;
      const window = target(key, capability, runId);
      if (window === undefined)
        return Effect.fail(
          new HostCallFailed({
            message:
              runId === undefined
                ? 'No TeXRA window is open for this project.'
                : 'No attached TeXRA window controls this Bot chat.',
          }),
        );
      // Only a task instruction or a Slack send can wait for a member
      // in Slack. Leave time to execute it after a last-minute approval.
      const within =
        isCoordinate &&
        ('instruction' in request.request ||
          (request.tool === 'slack' && request.request.action === 'send'))
          ? Duration.sum(ASKED_WITHIN.coordinate, BOT_REVIEW_WINDOW)
          : ASKED_WITHIN[kind];
      return call(window.calls).pipe(
        Effect.mapError(
          (error) => new HostCallFailed({ message: error.message }),
        ),
        Effect.timeoutOrElse({
          duration: within,
          orElse: () =>
            Effect.fail(
              new HostCallFailed({
                message: `The TeXRA window did not respond within ${Duration.format(within)}.`,
              }),
            ),
        }),
        // A reply that did not decode is the window's; a call ended with no
        // reply at all is its client closing as the window detached.
        Effect.catchCauseIf(
          (cause) => !Cause.hasFails(cause),
          (cause) =>
            Effect.fail(
              Cause.hasDies(cause)
                ? new HostCallFailed({
                    message: `The TeXRA window returned an unexpected response for ${kind}.`,
                  })
                : new HostCallFailed({
                    message: 'The TeXRA window closed before responding.',
                  }),
            ),
        ),
      );
    });

  /** The window went: its project hears once when no window of it is
   *  left. What it was asked ends as its client here closes. */
  const register = (window: Window) =>
    Effect.acquireRelease(
      Effect.sync(() => void windows.set(window.id, window)),
      () =>
        Effect.gen(function* () {
          windows.delete(window.id);
          if (
            !Iterable.some(
              windows.values(),
              (other) => other.key === window.key,
            )
          )
            yield* Effect.logWarning(
              `No TeXRA window of ${window.project} is attached: its tasks run without diagnostics, inline criticism, comment threads or PDF opening until one attaches.`,
            ).pipe(withLogChannel(CHANNEL));
        }),
    );

  const interactionsOf = (session: Session): SessionHost => {
    const key = session.roots.storage;
    return {
      emit: (event, payload) => {
        const window = target(key, 'notices');
        const notice = NOTICE_OF[event](payload);
        return window === undefined
          ? logFailure(CHANNEL, `Host notice ${event}`)(payload)
          : tell(window.calls.notices({ notice }, { discard: true }));
      },
    };
  };
  /** What `key`'s project's windows offer its runs' editor tools,
   *  routed to the window focused last that offers each. */
  const editorOf = (key: string): EditorCapabilities => {
    const coordinate: NonNullable<EditorCapabilities['coordinate']> = (
      request,
    ) =>
      ask(
        key,
        request.input,
        (calls) => calls.coordinate(request),
        request.runId,
      );
    const slack: NonNullable<EditorCapabilities['slack']> = (request) =>
      ask(key, request.input, (calls) => calls.slack(request), request.runId);
    return {
      get readDiagnostics(): EditorCapabilities['readDiagnostics'] {
        if (!offers(key, 'readDiagnostics')) return undefined;
        return (request) =>
          ask(key, 'readDiagnostics', (calls) =>
            calls.readDiagnostics(request),
          ).pipe(
            Effect.mapError(
              (failure) =>
                new DiagnosticsReadFailed({
                  message: failure.message,
                }),
            ),
          );
      },
      get addCriticism(): EditorCapabilities['addCriticism'] {
        if (!offers(key, 'addCriticism')) return undefined;
        return (entry) =>
          ask(key, 'addCriticism', (calls) => calls.addCriticism({ entry }));
      },
      get inlineComments(): EditorCapabilities['inlineComments'] {
        if (!offers(key, 'inlineComments')) return undefined;
        return (request) =>
          ask(key, 'inlineComments', (calls) =>
            calls.inlineComments({ request }),
          );
      },
      get coordinate(): EditorCapabilities['coordinate'] {
        return offers(key, 'coordinate') ? coordinate : undefined;
      },
      get slack(): EditorCapabilities['slack'] {
        return offers(key, 'slack') ? slack : undefined;
      },
      get openPdf(): EditorCapabilities['openPdf'] {
        if (!offers(key, 'openPdf')) return undefined;
        return (request) =>
          ask(key, 'openPdf', (calls) => calls.openPdf(request)).pipe(
            Effect.mapError(
              (failure) =>
                new PdfOpenFailed({
                  message: failure.message,
                }),
            ),
          );
      },
    };
  };
  /** A window's reply to a call of its client here. */
  const answer = (attachment: string, message: RpcMessage.FromServerEncoded) =>
    Effect.suspend(() => {
      const reply = windows.get(attachment)?.reply;
      return reply
        ? reply(message)
        : Effect.logWarning(
            `A TeXRA window answered a host call after its attachment ${attachment} ended`,
          ).pipe(withLogChannel(CHANNEL));
    });
  const focus = (attachment: string) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const window = windows.get(attachment);
      if (window) window.focusedAt = now;
    });
  return {
    register,
    interactionsOf,
    answer,
    focus,
    /** Files a task wrote past the editor's own write path, as this
     *  process's announcer heard them from the task's rows: every window
     *  whose project holds one hears it, so its file tree and decorations
     *  follow the service's tasks. */
    filesWritten: (absolutePaths: readonly string[]) =>
      Effect.forEach(
        [...windows.values()].filter(
          (window) =>
            window.capabilities.has('filesWritten') &&
            absolutePaths.some((path) => isPathWithin(window.project, path)),
        ),
        (window) =>
          tell(window.calls.filesWritten({ absolutePaths }, { discard: true })),
        { discard: true },
      ),
    /** What a session's project's windows offer its runs' editor tools, by
     *  the session's storage root: read live, so a capability is offered
     *  exactly while a window of the project offers it. */
    editors: editorRegistry(editorOf),
  };
};
type WindowTable = ReturnType<typeof makeWindowTable>;

const make = Effect.fn('make')(function* (table: WindowTable) {
  const { register, interactionsOf, answer, focus } = table;
  // Each session's presentation surface, held while a window of it is
  // attached. A session is a key by identity: a project reopened after an
  // idle close is a new session, given its own.
  const surfaces = yield* RcMap.make({
    lookup: (session: Session) => session.attach(interactionsOf(session)),
  });

  /** List a window of `session`'s project, called through `calls`, for the
   *  caller's scope. */
  const list = Effect.fnUntraced(function* (
    session: Session,
    capabilities: readonly HostCapability[],
    calls: WindowCalls,
    controls: Window['controls'],
    reply?: Window['reply'],
  ) {
    const window: Window = {
      id: crypto.randomUUID(),
      key: session.roots.storage,
      project: projectOf(session),
      capabilities: new Set(capabilities),
      controls,
      focusedAt: yield* Clock.currentTimeMillis,
      calls,
      ...(reply !== undefined && { reply }),
    };
    yield* register(window);
    // After the window is listed, so what the session queued while it
    // had none reaches this one.
    yield* RcMap.get(surfaces, Equal.byReferenceUnsafe(session));
    return window.id;
  });

  /** Attach a service window of `session`'s project offering
   *  `capabilities`: its id, then the calls for it, until the stream ends
   *  (the window went). */
  const attach = (
    session: Session,
    capabilities: readonly HostCapability[],
    controls: Window['controls'],
  ): Stream.Stream<HostAttachFrame> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const frames = yield* Queue.bounded<HostAttachFrame>(CALLS_AHEAD);
        const { protocol, receive } = yield* callOverMessages((message) =>
          Queue.offer(frames, { kind: 'call', message }).pipe(Effect.asVoid),
        );
        // Closed after the window is unlisted (finalizers run last-in
        // first-out): a call still waiting then ends as detached.
        const calls = yield* RpcClient.make(WindowRpcs).pipe(
          Effect.provideService(RpcClient.Protocol, protocol),
        );
        const id = yield* list(session, capabilities, calls, controls, receive);
        return Stream.concat(
          Stream.succeed<HostAttachFrame>({ kind: 'attached', attachment: id }),
          Stream.fromQueue(frames),
        );
      }),
    );
  return {
    attach,
    filesWritten: table.filesWritten,
    /** A window was focused: its project's calls go to it first. */
    focus,
    /** A window's answer to one call. */
    answer,
    /**
     * Attach `host`, a window of `session` (a session this process opened),
     * for the caller's scope: its calls reach the window's handlers in this
     * process as values, with no encoding (`RpcTest.makeClient` is
     * `effect/rpc`'s client over a group's handlers with no transport).
     * `focused` emits when the window gains focus, so the project's calls
     * come here first.
     */
    attachLocal: Effect.fn('HostWindows.attachLocal')(function* (
      session: Session,
      host: WindowHost,
      focused: Stream.Stream<void> = Stream.empty,
    ) {
      // Each call on its own fiber, as a service window's: a slow build
      // never holds the next. Closed after the window is unlisted, so a
      // call still waiting then ends as detached.
      const calls = yield* RpcTest.makeClient(WindowRpcs).pipe(
        Effect.provide(windowHandlers(host)),
      );
      const id = yield* list(session, capabilitiesOf(host), calls, () => true);
      yield* Effect.forkScoped(Stream.runForEach(focused, () => focus(id)));
    }),
  };
});

/** The windows attached to this process, served on every host's process
 *  runtime over the window table its plugins' editor tools read. */
export class HostWindows extends Context.Service<
  HostWindows,
  Effect.Success<ReturnType<typeof make>>
>()('@texra-ai/texra/server/HostWindows') {
  static readonly layer = (table: WindowTable) =>
    Layer.effect(HostWindows, make(table));
}
