// Node imports
import { Buffer } from 'node:buffer';

// Third-party imports
import {
  Effect,
  Exit,
  identity,
  Ref,
  type Scope,
  Stream,
  Struct,
} from 'effect';
import OpenAI from 'openai';

// Local imports - canonical model contract
import {
  completedTurn,
  FILE_UPLOAD_LIFETIME_SECONDS,
  type Model,
  type OpenAIResponsesConfiguration,
  type ResolvedTurn,
  backgroundCapable,
} from '../turn.js';
import {
  ModelError,
  sdkModelError,
  fillModelError,
  remoteOperation,
} from '../errors.js';
import { firstNumber, firstString } from './failureReply.js';
import { originOf } from '../protocol.js';
import { backgroundLifecycle } from './background.js';
import {
  decodeWireOrFail,
  ownedAbortSafeRequest,
  wireFail,
} from './transport.js';
import { filesApiUploads } from './uploadCache.js';
import {
  finishResponsesTurn,
  responseHistory,
} from './openaiResponsesLower.js';
import {
  openaiFailure,
  responseEvents,
  isRunningSnapshotEvent,
  sdkEvents,
  terminalParts,
} from './openaiResponsesCodec.js';
import {
  decodeUploadedFile,
  ResponseEventSchema,
  ResponseSchema,
} from './openaiResponsesWire.js';
import { assembleTurn } from './assembleTurn.js';
import {
  authorized,
  bearerHeaders,
  openaiClient,
  responseRequests,
  refuseAmbientOpenAiHeaders,
} from './openaiResponsesRequest.js';
import type { SessionToken } from '../node.js';

/** Direct Responses operations, with no application model adapter; its
 *  uploads live in the caller's scope. */
export const openaiResponsesModel = Effect.fn('llm.responses.model')(function* (
  config: OpenAIResponsesConfiguration,
  transport: {
    readonly bearer: string | SessionToken;
    readonly fetch?: typeof fetch;
  },
): Effect.fn.Return<Model, ModelError, Scope.Scope> {
  const origin = originOf(config);
  yield* refuseAmbientOpenAiHeaders;
  const { bearer } = transport;
  const client = openaiClient(
    config.deployment.endpoint,
    bearer,
    transport.fetch,
  );
  // Uploads serve the documents a turn sends, so they exist exactly where
  // the route takes one; the ChatGPT plan's backend and the vendor routes
  // take none.
  const uploads = config.supportsDocumentInput
    ? yield* filesApiUploads({
        providerName: 'OpenAI',
        model: origin.requestedModel,
        request: (call) =>
          authorized(bearer, (token) =>
            Effect.tryPromise({
              try: (signal) => call(signal, bearerHeaders(token)),
              catch: openaiFailure,
            }),
          ),
        parseUploaded: decodeUploadedFile,
        create: async (upload, signal, headers) =>
          client.files.create(
            {
              file: await OpenAI.toFile(
                Buffer.from(upload.base64, 'base64'),
                upload.filename,
                { type: upload.mimeType },
              ),
              purpose: 'user_data',
              expires_after: {
                anchor: 'created_at',
                seconds: FILE_UPLOAD_LIFETIME_SECONDS,
              },
            },
            { signal, headers },
          ),
        remove: (fileId, signal, headers) =>
          client.files.delete(fileId, { signal, headers }),
      })
    : null;
  const supportsBackground = backgroundCapable(config);
  const { prepareTurn, wire, preparedFinalizer } = responseRequests(
    config,
    origin,
    uploads,
    supportsBackground,
  );

  const createResponse = Effect.fn('llm.responses.create')(function* (
    input: ResolvedTurn,
    mode: ResolvedTurn['mode'],
  ) {
    const { finalize, parameters, headers } = yield* wire(input, mode);
    const signal = yield* Effect.abortSignal;
    const opened = yield* authorized(bearer, (token) =>
      Effect.tryPromise({
        try: () =>
          client.responses
            .create(
              {
                ...parameters,
                stream: true,
                ...(mode === 'background' ? { background: true } : {}),
              },
              { signal, headers: { ...headers, ...bearerHeaders(token) } },
            )
            .withResponse(),
        catch: openaiFailure,
      }),
    );
    // A route can answer the stream with a JSON error under HTTP 200, as
    // GLM's does for a rejected key (`{"code":401,"msg":…}`): that body is
    // the failure, where the empty event stream would read as a turn with
    // no result.
    if (
      opened.response.headers
        .get('content-type')
        ?.startsWith('application/json') === true
    ) {
      const body: unknown = yield* Effect.tryPromise({
        try: () => opened.response.json(),
        catch: openaiFailure,
      });
      const code = firstNumber(body, 'code');
      const status =
        code !== undefined && code >= 400 && code < 600 ? code : undefined;
      return yield* sdkModelError(
        body,
        { status, requestId: opened.request_id },
        firstString(body, 'msg') ??
          firstString(body, 'message') ??
          'The model answered the stream with a JSON reply.',
      );
    }
    return { finalize, opened };
  });

  const streamTurn: Model['streamTurn'] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { finalize, opened } = yield* createResponse(input, 'foreground');
        const requestId = opened.request_id ?? undefined;
        const enrich = (error: ModelError) =>
          fillModelError(error, { requestId });
        const chunks = yield* sdkEvents(opened.data, enrich);
        return responseEvents(chunks, origin, { finalize }).pipe(
          Stream.mapError(enrich),
        );
      }),
    );

  const lifecycle = backgroundLifecycle({
    origin,
    submit: Effect.fnUntraced(function* (input, learned) {
      const { opened } = yield* createResponse(input, 'background');
      yield* Ref.set(learned, { requestId: opened.request_id ?? undefined });
      const source = opened.data;
      const iterator = yield* Effect.acquireRelease(
        Effect.sync(() => source[Symbol.asyncIterator]()),
        (iterator, exit) => {
          const returnIterator = iterator.return?.bind(iterator);
          const close = returnIterator
            ? Effect.promise(() => returnIterator())
            : Effect.void;
          const abort = Effect.sync(() => source.controller.abort());
          // After the single read no next() is pending, so an accepted
          // submission lets the SDK join its body cancellation before
          // aborting the detached request; a failed one aborts first.
          return Exit.isSuccess(exit)
            ? close.pipe(Effect.ensuring(abort))
            : abort.pipe(Effect.andThen(close));
        },
      );
      const first = yield* Effect.tryPromise({
        try: () => iterator.next(),
        catch: openaiFailure,
      });
      if (first.done)
        return yield* wireFail(
          'Background submission ended without acceptance evidence.',
        );
      const { response, type } = yield* decodeWireOrFail(
        ResponseEventSchema,
        'Background acceptance is malformed.',
        first.value,
      );
      yield* Ref.update(learned, (known) => ({
        ...known,
        operation: remoteOperation(origin, response.id),
      }));
      if (
        (type === 'response.completed' && response.status === 'completed') ||
        (type === 'response.incomplete' && response.status === 'incomplete')
      )
        return yield* completedTurn(
          assembleTurn(Stream.make(yield* terminalParts(response, type)), {
            origin,
            provider: 'The model',
          }),
        );
      if (
        !isRunningSnapshotEvent(type) ||
        !['queued', 'in_progress'].includes(response.status)
      )
        return yield* new ModelError({
          kind: 'provider-rejection',
          message:
            response.error?.message ??
            'The provider did not acknowledge background work.',
          cause: response.error,
        });
      return undefined;
    }),
    observe: {
      stream: (operation, learned) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const signal = yield* Effect.abortSignal;
            const opened = yield* authorized(bearer, (token) =>
              Effect.tryPromise({
                try: () =>
                  client.responses
                    .retrieve(
                      operation.providerResponseId,
                      // From the stream's start: the operation records no
                      // position, and the replayed opening events only
                      // restate the identity. A background response is
                      // stored, so its reasoning is not asked for encrypted.
                      { stream: true },
                      { signal, headers: bearerHeaders(token) },
                    )
                    .withResponse(),
                catch: openaiFailure,
              }),
            );
            yield* Ref.update(learned, (known) => ({
              ...known,
              requestId: opened.request_id ?? undefined,
            }));
            const events = yield* sdkEvents(opened.data, identity);
            return responseEvents(events, origin, {
              observedResponseId: operation.providerResponseId,
            });
          }),
        ),
    },
    cancel: Effect.fnUntraced(function* (operation, learned) {
      const reply = yield* authorized(bearer, (token) =>
        ownedAbortSafeRequest(
          (signal) =>
            client.responses
              .cancel(operation.providerResponseId, {
                signal,
                headers: bearerHeaders(token),
              })
              .withResponse(),
          openaiFailure,
        ),
      );
      yield* Ref.update(learned, (known) => ({
        ...known,
        requestId: reply.request_id ?? undefined,
      }));
      // Cancellation cannot request encrypted output includes. Report status only.
      const invalid =
        'Cancellation returned invalid response identity or status.';
      const parsed = yield* decodeWireOrFail(
        ResponseSchema.mapFields(
          Struct.pick(['id', 'object', 'model', 'status']),
        ),
        invalid,
        reply.data,
      );
      if (parsed.id !== operation.providerResponseId)
        return yield* wireFail(invalid);
      return parsed.status;
    }),
    // The same anchor the foreground completion builds: an observed or
    // submitted turn chains on `previous_response_id` too.
    finalize: (turn, result) =>
      preparedFinalizer(turn)?.(result) ??
      Effect.succeed(
        finishResponsesTurn(responseHistory(config, turn), turn, result),
      ),
  });
  const background = supportsBackground ? lifecycle : undefined;

  return Object.freeze({
    prepareTurn,
    streamTurn,
    ...(uploads !== null ? { uploadFile: uploads.uploadFile } : {}),
    ...(background === undefined ? {} : { background }),
  });
});
