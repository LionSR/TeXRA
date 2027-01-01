/**
 * JSON-RPC 2.0 over a byte stream and a byte sink, in the framing the peer's
 * protocol names: LSP's `Content-Length: <n>\r\n\r\n<json>` (a language server)
 * or one message a line (an Agent Client Protocol agent).
 *
 * The connection has one terminal state: `close(reason)` fails every pending
 * request with {@link JsonRpcConnectionDisposed} carrying that reason, drops
 * later notifications and refuses later requests. The end of the input stream
 * alone does not close it: a child process's exit can precede the end of its
 * output, so {@link connectJsonRpcProcess} closes on the exit once every answer
 * written was read, and a writer failure waits for the same (2s at most).
 */

import { Buffer } from 'node:buffer';

import {
  type Cause,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Option,
  type PlatformError,
  Queue,
  type Result,
  Schema,
  type Sink,
  Stream,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process';

import { withLogChannel } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { keepStderrTail } from '@utils/system/execUtils';
import { headExcerpt } from '@utils/text/excerpt';

const CHANNEL = 'JsonRpcConnection';

const METHOD_NOT_FOUND = -32601;

/** The connection was closed; `message` is the closer's reason. */
export class JsonRpcConnectionDisposed extends Schema.TaggedError<JsonRpcConnectionDisposed>()(
  'JsonRpcConnectionDisposed',
  { message: Schema.String },
) {}

/** The peer answered a request with a JSON-RPC error, of the peer's `code`. */
export class JsonRpcRequestError extends Schema.TaggedError<JsonRpcRequestError>()(
  'JsonRpcRequestError',
  {
    method: Schema.String,
    message: Schema.String,
    code: Schema.optional(Schema.Number),
    cause: Schema.Defect(),
  },
) {}

/** The peer's bytes are not a JSON-RPC message in the connection's framing, or
 *  end inside one. Ends the reader. */
class JsonRpcFrameError extends Schema.TaggedError<JsonRpcFrameError>()(
  'JsonRpcFrameError',
  { message: Schema.String },
) {}

/** A JSON-RPC peer (`connectJsonRpcProcess`). */
export interface JsonRpcConnection {
  /** Send a request and wait for its answer; fails with the peer's error
   *  or once the connection has closed. */
  readonly request: (
    method: string,
    params?: unknown,
  ) => Effect.Effect<unknown, JsonRpcRequestError | JsonRpcConnectionDisposed>;
  /** Send a notification; after `close` it is dropped. */
  readonly notify: (method: string, params?: unknown) => Effect.Effect<void>;
  /** Fail every pending request with `reason` and refuse later ones. Idempotent. */
  readonly close: (reason: string) => Effect.Effect<void>;
}

export interface JsonRpcConnectionOptions {
  /** The peer's output: bytes we decode. */
  readonly input: Stream.Stream<Uint8Array, Error>;
  /** The peer's input: bytes we encode. */
  readonly output: Sink.Sink<void, Uint8Array, never, Error>;
  /** How the peer's protocol separates messages: LSP's `Content-Length`
   *  header, or a line each. */
  readonly framing: 'content-length' | 'lines';
  readonly onNotification: (
    method: string,
    params: unknown,
  ) => Effect.Effect<void>;
  /** The answer to a request the peer sends; none refuses it as a method
   *  nobody here serves. Read in the order the input arrives, so the next
   *  message waits for it. */
  readonly onRequest?: (
    method: string,
    params: unknown,
  ) => Effect.Effect<Option.Option<unknown>>;
}

interface PendingRequest {
  readonly method: string;
  readonly deferred: Deferred.Deferred<
    unknown,
    JsonRpcRequestError | JsonRpcConnectionDisposed
  >;
}

const JsonRpcBodySchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(
      Schema.NullOr(Schema.Union([Schema.Number, Schema.String])),
    ),
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Unknown),
    result: Schema.optional(Schema.Unknown),
    // Some peers send a null beside a `result`, though the protocol has none.
    error: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          code: Schema.optional(Schema.Number),
          message: Schema.optional(Schema.String),
          data: Schema.optional(Schema.Unknown),
        }),
      ),
    ),
  }),
);
type JsonRpcMessage = typeof JsonRpcBodySchema.Type;

const CONTENT_LENGTH = /Content-Length:\s*(\d+)/i;
const HEADER_END = '\r\n\r\n';

function encodeFrame(
  message: object,
  framing: JsonRpcConnectionOptions['framing'],
): Uint8Array {
  if (framing === 'lines')
    return Buffer.from(`${JSON.stringify(message)}\n`, 'utf8');
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}${HEADER_END}`, 'ascii'),
    body,
  ]);
}

/** The input not yet split into frames: its chunks as they came, their size,
 *  and the size its first frame needs once that frame's header was read (0
 *  before), so a long body is joined once, when it is whole. */
interface PendingInput {
  readonly chunks: Uint8Array[];
  readonly size: number;
  readonly frameEnd: number;
}

/** Add `chunk` to `input` and split the complete frames off its front,
 *  parsing their bodies. */
const takeFrames = (
  input: PendingInput,
  chunk: Uint8Array,
): Effect.Effect<
  readonly [rest: PendingInput, messages: ReadonlyArray<JsonRpcMessage>],
  JsonRpcFrameError
> =>
  Effect.gen(function* () {
    input.chunks.push(chunk);
    const size = input.size + chunk.length;
    if (size < input.frameEnd) return [{ ...input, size }, []] as const;
    const messages: JsonRpcMessage[] = [];
    let rest = Buffer.concat(input.chunks, size);
    let frameEnd = 0;
    for (;;) {
      const headerEnd = rest.indexOf(HEADER_END);
      if (headerEnd < 0) break;
      const header = rest.subarray(0, headerEnd).toString('ascii');
      const length = CONTENT_LENGTH.exec(header)?.[1];
      if (length === undefined) {
        return yield* new JsonRpcFrameError({
          message: `Frame header without Content-Length: ${header}`,
        });
      }
      const bodyStart = headerEnd + HEADER_END.length;
      const bodyEnd = bodyStart + Number.parseInt(length, 10);
      if (rest.length < bodyEnd) {
        frameEnd = bodyEnd;
        break;
      }
      messages.push(
        yield* parseBody(rest.subarray(bodyStart, bodyEnd).toString('utf8')),
      );
      rest = rest.subarray(bodyEnd);
    }
    // Copy the tail so the consumed prefix is not retained by the slice.
    const tail = Buffer.from(rest);
    return [
      { chunks: tail.length === 0 ? [] : [tail], size: tail.length, frameEnd },
      messages,
    ] as const;
  });

const parseBody = (
  body: string,
): Effect.Effect<JsonRpcMessage, JsonRpcFrameError> =>
  Schema.decodeEffect(JsonRpcBodySchema)(body).pipe(
    Effect.mapError(
      (error) =>
        new JsonRpcFrameError({
          message: `Frame body is not a JSON-RPC message: ${headExcerpt(body, 200)}\n${error.message}`,
        }),
    ),
  );

export const makeJsonRpcConnection = Effect.fn('JsonRpc.make')(function* (
  options: JsonRpcConnectionOptions,
) {
  /** The requests awaiting an answer, by id, in the order they were sent. */
  const pending = new Map<number, PendingRequest>();
  let lastId = 0;
  let closed: string | undefined;
  const outbound = yield* Queue.make<Uint8Array, Cause.Done>();
  const inputDone = yield* Deferred.make<void>();
  const debug = (message: string) =>
    Effect.logDebug(message).pipe(withLogChannel(CHANNEL));

  const close = Effect.fn('JsonRpc.close')(function* (reason: string) {
    if (closed !== undefined) return;
    closed = reason;
    const waiting = [...pending.values()];
    pending.clear();
    yield* Queue.end(outbound);
    for (const { deferred } of waiting)
      yield* Deferred.fail(
        deferred,
        new JsonRpcConnectionDisposed({ message: reason }),
      );
  });

  /** Queue a frame; a frame offered after the queue ended is dropped. */
  const send = (message: object): Effect.Effect<void> =>
    Effect.asVoid(Queue.offer(outbound, encodeFrame(message, options.framing)));

  const dispatch = Effect.fn('JsonRpc.dispatch')(function* (
    message: JsonRpcMessage,
  ) {
    if (message.method === undefined) {
      if (typeof message.id !== 'number')
        return yield* debug('Ignoring message without method or numeric id');
      const entry = pending.get(message.id);
      if (!entry)
        return yield* debug(`Response for unknown request id ${message.id}`);
      pending.delete(message.id);
      yield* message.error
        ? Deferred.fail(
            entry.deferred,
            new JsonRpcRequestError({
              method: entry.method,
              message: message.error.message ?? 'JSON-RPC error',
              code: message.error.code,
              cause: message.error,
            }),
          )
        : Deferred.succeed(entry.deferred, message.result);
      return;
    }
    if (message.id != null) {
      const answer = options.onRequest
        ? yield* options.onRequest(message.method, message.params)
        : Option.none();
      yield* send({
        jsonrpc: '2.0',
        id: message.id,
        ...(Option.isSome(answer)
          ? { result: answer.value }
          : {
              error: {
                code: METHOD_NOT_FOUND,
                message: `Method not found: ${message.method}`,
              },
            }),
      });
      return;
    }
    yield* options.onNotification(message.method, message.params);
  });

  yield* Effect.forkScoped(
    Stream.fromQueue(outbound).pipe(
      Stream.run(options.output),
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          if (closed === undefined)
            yield* debug(`stdin write failed: ${toErrorMessage(error)}`);
          yield* Effect.timeoutOption(Deferred.await(inputDone), '2 seconds');
          yield* close(`JSON-RPC output failed: ${toErrorMessage(error)}`);
        }),
      ),
    ),
  );
  const messages: Stream.Stream<JsonRpcMessage, Error> =
    options.framing === 'lines'
      ? options.input.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter((line) => line.trim() !== ''),
          Stream.mapEffect(parseBody),
        )
      : options.input.pipe(
          Stream.concat(Stream.succeed(null)),
          Stream.mapAccumEffect(
            (): PendingInput => ({ chunks: [], size: 0, frameEnd: 0 }),
            (input, chunk) => {
              if (chunk !== null) return takeFrames(input, chunk);
              // The final marker is reached only after normal end of input.
              return input.size === 0
                ? Effect.succeed([input, []] as const)
                : Effect.fail(
                    new JsonRpcFrameError({
                      message: 'JSON-RPC input ended in the middle of a frame.',
                    }),
                  );
            },
          ),
        );
  yield* Effect.forkScoped(
    messages.pipe(
      Stream.runForEach(dispatch),
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          if (closed === undefined)
            yield* debug(`connection error: ${toErrorMessage(error)}`);
          yield* close(`JSON-RPC input failed: ${toErrorMessage(error)}`);
        }),
      ),
      Effect.ensuring(Deferred.succeed(inputDone, undefined)),
    ),
  );
  // Registered after the fibers, so it runs before they are interrupted: every
  // pending request fails with a reason.
  yield* Effect.addFinalizer(() => close('JsonRpcConnection disposed'));

  const notify = Effect.fn('JsonRpc.notify')(function* (
    method: string,
    params?: unknown,
  ) {
    if (closed === undefined) yield* send({ jsonrpc: '2.0', method, params });
  });

  const request = Effect.fn('JsonRpc.request')(function* (
    method: string,
    params?: unknown,
  ) {
    const deferred = yield* Deferred.make<
      unknown,
      JsonRpcRequestError | JsonRpcConnectionDisposed
    >();
    return yield* Effect.acquireUseRelease(
      Effect.suspend(() => {
        if (closed !== undefined)
          return Effect.fail(
            new JsonRpcConnectionDisposed({ message: closed }),
          );
        lastId += 1;
        pending.set(lastId, { method, deferred });
        return Effect.succeed(lastId);
      }),
      (id) =>
        Effect.andThen(
          send({ jsonrpc: '2.0', id, method, params }),
          Deferred.await(deferred),
        ),
      // An answer or `close` took the entry. Any other end takes it here,
      // and tells the peer that a call it interrupted is no longer wanted.
      (id, exit) =>
        Effect.suspend(() =>
          pending.delete(id) && Exit.hasInterrupts(exit)
            ? notify('$/cancelRequest', { id })
            : Effect.void,
        ),
    );
  });

  const connection: JsonRpcConnection = { request, notify, close };
  return { connection, inputEnded: Deferred.await(inputDone) };
});

/** How a child process's connection is made and what its end says. */
export interface JsonRpcProcessOptions extends Omit<
  JsonRpcConnectionOptions,
  'input' | 'output'
> {
  /** How much of the end of the process's stderr `end` is given. */
  readonly stderrTailLimit: number;
  /** Each piece of stderr as it arrives. */
  readonly onStderr: (text: string) => Effect.Effect<void>;
  /** How long the close waits, after the exit, for the process's output to
   *  be read: a grandchild may hold the pipes open. */
  readonly drainTimeout: Duration.Input;
  /** The reason the connection closes with, from the process's exit (a
   *  failure when a signal ended it) and the end of its stderr. */
  readonly end: (
    exit: Result.Result<
      ChildProcessSpawner.ExitCode,
      PlatformError.PlatformError
    >,
    stderrTail: string,
  ) => Effect.Effect<string>;
}

/**
 * A JSON-RPC connection over a child process's stdio, closed with the owner's
 * reason once the process has exited and its output was read: a reply already
 * written still reaches its request. `exited` holds the exit from then on.
 */
export const connectJsonRpcProcess = Effect.fn('JsonRpc.process')(function* (
  handle: ChildProcessSpawner.ChildProcessHandle,
  options: JsonRpcProcessOptions,
) {
  const stderr = yield* keepStderrTail(handle.stderr, options.stderrTailLimit);
  yield* Effect.forkScoped(
    stderr.stream.pipe(
      Stream.runForEach(options.onStderr),
      Effect.ignore({
        log: 'Warn',
        message:
          "A JSON-RPC server's stderr could not be read; its tail ends here",
      }),
      withLogChannel(CHANNEL),
    ),
  );
  const { connection, inputEnded } = yield* makeJsonRpcConnection({
    ...options,
    input: handle.stdout,
    output: handle.stdin,
  });
  const exited =
    yield* Deferred.make<
      Result.Result<ChildProcessSpawner.ExitCode, PlatformError.PlatformError>
    >();
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      const exit = yield* Effect.result(handle.exitCode);
      yield* Effect.all([inputEnded, stderr.ended], {
        concurrency: 'unbounded',
      }).pipe(Effect.timeoutOption(options.drainTimeout));
      yield* connection.close(yield* options.end(exit, yield* stderr.tail));
      yield* Deferred.succeed(exited, exit);
    }),
  );
  return { connection, exited };
});
