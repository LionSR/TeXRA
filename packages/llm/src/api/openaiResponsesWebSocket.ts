// Third-party imports
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Queue,
  type Scope,
  ScopedRef,
  Semaphore,
  Stream,
} from 'effect';
import { ResponsesWS } from 'openai/resources/responses/ws';

// Local imports - canonical model contract
import { type Model, type OpenAIResponsesConfiguration } from '../turn.js';
import { ModelError, sdkModelError } from '../errors.js';
import { withResponsesContinuation } from './openaiResponsesLower.js';
import { responseEvents } from './openaiResponsesCodec.js';
import {
  WebSocketEnvelopeSchema,
  WebSocketErrorSchema,
} from './openaiResponsesWire.js';
import { originOf } from '../protocol.js';
import { decodeWireOrFail } from './transport.js';
import {
  authorized,
  openaiClient,
  prepareResponsesTurn,
  refuseAmbientOpenAiHeaders,
  responseParameters,
} from './openaiResponsesRequest.js';
import type { SessionToken } from '../node.js';

/** A connection older than this is replaced before its next turn. */
const MAX_CONNECTION_AGE_MS = 55 * 60_000;

/** A handshake that has not finished by then fails as a transport error. */
const OPEN_TIMEOUT = '30 seconds';

/** A stalled reader cannot retain an unlimited number of provider events. */
const MAX_BUFFERED_EVENTS = 1024;

const closed = (cause?: unknown) =>
  new ModelError({
    kind: 'transport',
    message: 'The Responses connection closed.',
    cause,
  });

const transportFailure = (cause: unknown) =>
  new ModelError({
    kind: 'transport',
    message: 'The Responses WebSocket failed.',
    cause,
  });

/**
 * One physical connection, which carries one turn at a time and is unusable
 * once a turn fails, the socket closes, data arrives with no turn reading, or
 * it ages out.
 */
const connect = Effect.fnUntraced(function* (
  config: OpenAIResponsesConfiguration,
  token: string,
) {
  const origin = originOf(config);
  const openedAt = yield* Clock.currentTimeMillis;
  const scope = yield* Effect.scope;
  let invalid: ModelError | undefined;
  let reading = false;
  let latestResponseId: string | undefined;
  const events = yield* Queue.bounded<unknown, ModelError>(MAX_BUFFERED_EVENTS);
  const opened = yield* Deferred.make<void, ModelError>();
  const fail = (error: ModelError) => {
    Deferred.doneUnsafe(opened, Effect.fail(error));
    Queue.failCauseUnsafe(events, Cause.fail(error));
  };
  const connection = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const client = new ResponsesWS(
          openaiClient(config.deployment.endpoint, token),
          {
            followRedirects: false,
            reconnect: null,
            perMessageDeflate: true,
            // Preserve the Node ws receive limit. The SDK defaults to unlimited.
            maxPayload: 100 * 1024 * 1024,
          },
        );
        const socket = client.socket.platformSocket;
        socket.once('open', () => Deferred.doneUnsafe(opened, Effect.void));
        // The SDK's socket error does not carry the HTTP status of a refusal.
        socket.once('unexpected-response', (_request, response) => {
          const status = response.statusCode;
          const headers = new Headers();
          for (const [name, value] of Object.entries(response.headers))
            if (value !== undefined)
              headers.set(
                name,
                Array.isArray(value) ? value.join(', ') : value,
              );
          // Read as any refused HTTP request is: its status, the wait the
          // reply asks for and its word that a retry cannot help.
          fail(
            sdkModelError(
              undefined,
              { status, headers, requestId: headers.get('x-request-id') },
              `The Responses WebSocket handshake was rejected${status === undefined ? '' : ` (${status})`}.`,
            ),
          );
          response.destroy();
          socket.terminate();
        });
        socket.once('error', (cause) => fail(transportFailure(cause)));
        client.on('close', () => fail(closed()));
        client.on('event', (event) => {
          if (Queue.offerUnsafe(events, event)) return;
          fail(
            new ModelError({
              kind: 'transport',
              message: 'The Responses connection exceeded its event buffer.',
            }),
          );
          socket.terminate();
        });
        client.on('raw', (data) => {
          fail(
            new ModelError({
              kind: 'provider-rejection',
              message:
                typeof data === 'string'
                  ? 'The Responses connection returned invalid JSON.'
                  : 'The Responses connection returned a binary frame.',
            }),
          );
        });
        client.on('error', (cause) => {
          // A provider error also arrives on `event` with its wire status.
          if (cause.error !== undefined) return;
          // ResponsesWS reports invalid event types by message alone.
          const reserved =
            cause.message === 'received reserved WebSocket event type';
          if (
            reserved ||
            cause.message ===
              'received invalid WebSocket event: expected an object with an own string type'
          ) {
            fail(
              new ModelError({
                kind: 'provider-rejection',
                message: cause.message,
                retryable: !reserved,
                cause,
              }),
            );
            return;
          }
          fail(transportFailure(cause));
        });
        return client;
      },
      catch: transportFailure,
    }),
    ({ socket: { platformSocket: socket } }) =>
      Effect.callback<void>((resume) => {
        if (socket.readyState === socket.CLOSED) {
          resume(Effect.void);
          return;
        }
        socket.once('close', () => resume(Effect.void));
        socket.terminate();
      }),
  );
  const ws = connection.socket.platformSocket;
  const invalidate = (error: ModelError) => {
    invalid ??= error;
    ws.terminate();
  };
  // ScopedRef acquires uninterruptibly, so make the handshake wait interruptible.
  yield* Deferred.await(opened).pipe(
    Effect.timeoutOrElse({
      duration: OPEN_TIMEOUT,
      orElse: () =>
        new ModelError({
          kind: 'transport',
          message: `The Responses WebSocket did not open within ${OPEN_TIMEOUT}.`,
        }),
    }),
    Effect.interruptible,
  );
  const pull = Queue.takeBetween(events, 1, Number.MAX_SAFE_INTEGER);

  // Between turns one read waits on the socket. A frame or a close it gets
  // before a turn claims it makes the connection unusable; a turn that
  // claims it takes its result as the turn's first frames. The read starts
  // at once, so a frame already buffered when a turn ends is seen then and
  // not taken by the next turn.
  const watch = Effect.gen(function* () {
    const fiber = yield* Effect.forkIn(pull, scope, {
      startImmediately: true,
    });
    fiber.addObserver((exit) => {
      if (reading) return;
      invalidate(
        Exit.isSuccess(exit)
          ? new ModelError({
              kind: 'provider-rejection',
              message:
                'The Responses connection received data without an active turn.',
            })
          : closed(exit.cause),
      );
    });
    return fiber;
  });
  let waiting = yield* watch;

  const ping = Effect.callback<void>((resume) => {
    ws.ping((cause: Error | undefined) => {
      if (cause) invalidate(transportFailure(cause));
      resume(Effect.void);
    });
  });
  yield* Effect.suspend(() => (invalid ? Effect.void : ping)).pipe(
    Effect.delay('30 seconds'),
    Effect.repeat({ while: () => !invalid }),
    Effect.forkScoped,
  );

  /** Send one turn and stream its events; the caller's scope holds the turn. */
  const send = (input: Parameters<Model['streamTurn']>[0]) => {
    let completed = false;
    // The frames a read returned that the turn has not decoded yet.
    const frames: unknown[] = [];
    let claimed: typeof waiting | undefined;
    return Effect.gen(function* () {
      const { turn, parameters } = yield* responseParameters(
        config,
        origin,
        input,
        'foreground',
        null,
      );
      yield* Effect.acquireRelease(
        Effect.suspend(() => {
          if (invalid) return Effect.fail(invalid);
          reading = true;
          claimed = waiting;
          return Effect.void;
        }),
        Effect.fnUntraced(function* (_, exit) {
          if (!completed || Exit.isFailure(exit)) return invalidate(closed());
          reading = false;
          waiting = yield* watch;
        }),
      );
      yield* Effect.try({
        try: () => connection.send({ type: 'response.create', ...parameters }),
        catch: transportFailure,
      });
      const chunks = Stream.fromEffectRepeat(
        Effect.gen(function* () {
          if (frames.length === 0) {
            const read = claimed === undefined ? pull : Fiber.join(claimed);
            claimed = undefined;
            frames.push(...(yield* read));
          }
          const raw = frames.shift();
          const envelope = yield* decodeWireOrFail(
            WebSocketEnvelopeSchema,
            'The Responses event does not belong to the implicit lane.',
            raw,
          );
          if (envelope.type === 'error') {
            const rejected = yield* decodeWireOrFail(
              WebSocketErrorSchema,
              'The Responses connection returned a malformed error.',
              raw,
            );
            return yield* sdkModelError(
              rejected.error,
              { status: rejected.status },
              rejected.error.message,
            );
          }
          return raw;
        }),
      );
      return responseEvents(chunks, origin, (result) =>
        Effect.succeed(withResponsesContinuation(turn, result)),
      ).pipe(
        Stream.mapEffect(
          Effect.fnUntraced(function* (event) {
            if (event.kind === 'identified') {
              if (event.providerResponseId === latestResponseId)
                return yield* new ModelError({
                  kind: 'provider-rejection',
                  message:
                    'The Responses connection repeated its preceding response identity.',
                });
            }
            if (event.kind !== 'completed') return event;
            if (frames.length > 0)
              return yield* new ModelError({
                kind: 'provider-rejection',
                message:
                  'The Responses connection buffered data beyond its terminal event.',
              });
            latestResponseId = event.result.providerResponseId ?? undefined;
            completed = true;
            return event;
          }),
        ),
      );
    });
  };

  return {
    usable: Effect.map(
      Clock.currentTimeMillis,
      (now) => invalid === undefined && now - openedAt < MAX_CONNECTION_AGE_MS,
    ),
    send,
    /** The token the connection opened with. */
    token,
  };
});

/**
 * A Responses model over WebSocket. Its turns take the connection one after
 * another, and a turn that finds it unusable opens the next one first, so a
 * failed turn or a dropped socket never reaches the caller's next turn.
 */
export const openaiResponsesWebSocketModel = Effect.fn(
  'llm.responses.webSocketModel',
)(function* (
  config: OpenAIResponsesConfiguration,
  bearer: string | SessionToken,
): Effect.fn.Return<Model, ModelError, Scope.Scope> {
  const origin = originOf(config);
  yield* refuseAmbientOpenAiHeaders;
  const endpoint = new URL(config.deployment.endpoint);
  if (endpoint.username || endpoint.password)
    return yield* new ModelError({
      kind: 'invalid-request',
      message:
        'Responses endpoint credentials cannot override the selected authentication.',
    });
  if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:')
    return yield* new ModelError({
      kind: 'invalid-request',
      message: 'The Responses endpoint must use HTTP or HTTPS.',
    });
  // Each connection opens on the token current then; one the handshake
  // rejects is handed back and the next tried once.
  const open = authorized(bearer, (token) => connect(config, token));
  const connection = yield* ScopedRef.fromAcquire(open);
  const lane = yield* Semaphore.make(1);

  const prepareTurn: Model['prepareTurn'] = (request) =>
    prepareResponsesTurn(config, origin, request, null, undefined);
  const streamTurn: Model['streamTurn'] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* Semaphore.takeScoped(lane, 1);
        if (!(yield* (yield* ScopedRef.get(connection)).usable))
          yield* ScopedRef.set(connection, open);
        const current = yield* ScopedRef.get(connection);
        const turn = yield* current.send(input);
        if (typeof bearer === 'string') return turn;
        // A session token the provider rejects on an open connection, before
        // the turn streamed anything, is handed back once and the turn sent
        // again on a new connection; the rejected request was not billed.
        let streamed = false;
        return turn.pipe(
          Stream.tap(() =>
            Effect.sync(() => {
              streamed = true;
            }),
          ),
          Stream.catchIf(
            (error) => !streamed && error.kind === 'authentication',
            () =>
              Stream.unwrap(
                Effect.gen(function* () {
                  yield* bearer.rejected(current.token);
                  yield* ScopedRef.set(connection, open);
                  return yield* (yield* ScopedRef.get(connection)).send(input);
                }),
              ),
          ),
        );
      }),
    );
  return Object.freeze({
    prepareTurn,
    streamTurn,
  });
});
