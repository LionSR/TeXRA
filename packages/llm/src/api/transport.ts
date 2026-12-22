// Third-party imports
import {
  Cause,
  Effect,
  Exit,
  Predicate,
  Schema,
  type Scope,
  Stream,
} from 'effect';

// Local imports - canonical protocol binding
import { JsonObjectSchema } from '../protocol.js';

// Local imports - canonical model errors
import { invalidRequest, ModelError } from '../errors.js';

/**
 * The value a pull source yields while it is not done: the `value` of the
 * not-done member of a `ReadableStreamReadResult` or `IteratorResult`. Taking
 * it from that member alone is what keeps the done member's `undefined` out
 * of the stream's element type.
 */
type PullValue<R> = R extends { done?: false; value: infer A } ? A : never;

/**
 * One pull's result, discriminated on `done`: a value while not done. A pull
 * source's result type is constrained by this over its own {@link PullValue},
 * so checking `done` narrows to the member that carries the value.
 */
type PullResult<A> =
  | { readonly done?: false; readonly value: A }
  | { readonly done: true };

/**
 * A stream over a pull source — a `ReadableStreamDefaultReader` or an async
 * iterator — that ends when the source reports `done`.
 */
export const pullStream = <R extends PullResult<PullValue<R>>, E>(
  pull: () => PromiseLike<R>,
  onError: (cause: unknown) => E,
): Stream.Stream<PullValue<R>, E> =>
  Stream.fromEffectRepeat(
    Effect.tryPromise({ try: () => pull(), catch: onError }).pipe(
      Effect.flatMap((next) =>
        next.done ? Cause.done() : Effect.succeed(next.value),
      ),
    ),
  );

/**
 * A stream over a foreign SDK's async iterator, which the scope closes: the
 * request aborts first, since a queued `return` cannot release a pending SDK
 * read until then. A rejected `return` is a defect, raised through
 * `cleanupFailure`.
 */
export const sdkStream = Effect.fn('llm.sdkStream')(function* <E>(
  source: AsyncIterable<unknown> & { readonly controller: AbortController },
  onError: (cause: unknown) => E,
  cleanupFailure: (cause: unknown) => unknown = (cause) => cause,
) {
  const iterator = yield* Effect.acquireRelease(
    Effect.sync(() => source[Symbol.asyncIterator]()),
    (iterator) => {
      source.controller.abort();
      const returnIterator = iterator.return?.bind(iterator);
      // The rejection is raised as a defect on the next line, whatever it is.
      // @effect-diagnostics unknownInEffectCatch:off
      return returnIterator
        ? Effect.tryPromise({
            try: () => returnIterator(),
            catch: cleanupFailure,
          }).pipe(Effect.orDie)
        : Effect.void;
    },
  );
  // @effect-diagnostics unknownInEffectCatch:warning
  return pullStream(() => iterator.next(), onError);
});

const decodeToolArguments = Schema.decodeUnknownEffect(
  Schema.fromJsonString(JsonObjectSchema),
);

/**
 * Parses a persisted local-call's argument text back into the JSON object a
 * provider request carries. This process authored the history, so a
 * malformed payload is our bug, not the model's: every protocol reports it
 * as `invalid-request`.
 */
export const parseOutboundToolArguments = (
  argumentsText: string,
): Effect.Effect<typeof JsonObjectSchema.Type, ModelError> =>
  decodeToolArguments(argumentsText).pipe(
    Effect.mapError((cause) =>
      invalidRequest(
        'History carries local-call arguments that are not a JSON object.',
        cause,
      ),
    ),
  );

/**
 * Parses a tool call's argument text as a provider just returned it. The
 * model authored this output, so a malformed payload is the provider's
 * rejection; `provider` names the source in the surfaced message.
 */
export const parseInboundToolArguments = (
  argumentsText: string,
  provider: string,
): Effect.Effect<typeof JsonObjectSchema.Type, ModelError> =>
  decodeToolArguments(argumentsText).pipe(
    Effect.mapError(
      (cause) =>
        new ModelError({
          kind: 'provider-rejection',
          message: `${provider} returned tool call arguments that are not a JSON object.`,
          cause,
        }),
    ),
  );

/**
 * A wire parser's failure shorthand: an `Effect.fail` carrying a `ModelError`.
 * A provider's streamed output is the model's, so an event we cannot explain
 * defaults to the provider's rejection; a recognized one this route cannot
 * carry passes `invalid-request`.
 */
export const wireFail = (
  message: string,
  kind: ModelError['kind'] = 'provider-rejection',
): Effect.Effect<never, ModelError> =>
  Effect.fail(new ModelError({ kind, message }));

/**
 * The rejection for a stream event whose `type` this version does not
 * support. The provider sends that event again on every repeat of the
 * request, so it is not retried.
 */
export const unsupportedStreamEvent = (
  provider: string,
  type: string,
): ModelError =>
  new ModelError({
    kind: 'provider-rejection',
    retryable: false,
    message: `${provider} sent a stream event of a type this version does not support: ${type}.`,
  });

/**
 * Decodes one raw wire value with `schema`, failing as the provider's
 * rejection with `message` when it does not match. The process did not author provider
 * output, so a mismatch is the model's; the parse failure rides along as the
 * surfaced error's cause.
 */
export const decodeWireOrFail = <A>(
  schema: Schema.Codec<A, unknown>,
  message: string,
  raw: unknown,
): Effect.Effect<A, ModelError> =>
  Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.mapError(
      (cause) =>
        new ModelError({
          kind: 'provider-rejection',
          message,
          cause,
        }),
    ),
  );

/** A rejection decides whether the request can be repeated. A broken
 * usage report is a separate accounting error and supplies no counts. */
export const rejectionUsage = <A>(
  schema: Schema.Codec<A, unknown>,
  raw: unknown,
) =>
  Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.catch((cause) =>
      Effect.logWarning(
        'The provider rejected the request and reported invalid usage.',
        cause.message,
      ).pipe(Effect.as(undefined)),
    ),
  );

/**
 * Decodes one stream event with `schema`, a union tagged by the field that
 * names an event's type (`Schema.toTaggedUnion`). An event whose type the
 * union does not name is refused as not retryable: the provider sends it
 * again on every repeat of the request. A malformed event of a named type
 * is the provider's rejection with `message`, as {@link decodeWireOrFail}.
 */
export const decodeStreamEvent = <A>(
  provider: string,
  schema: Schema.Codec<A, unknown> & {
    readonly tag: PropertyKey;
    readonly discriminants: ReadonlyArray<PropertyKey>;
  },
  message: string,
  raw: unknown,
): Effect.Effect<A, ModelError> => {
  const type = Predicate.hasProperty(raw, schema.tag)
    ? raw[schema.tag]
    : undefined;
  return typeof type !== 'string' || schema.discriminants.includes(type)
    ? decodeWireOrFail(schema, message, raw)
    : Effect.fail(unsupportedStreamEvent(provider, type));
};

/**
 * Waits out `pending` at scope close. A rejection is dropped only when it
 * repeats the cause the primary failure in `exit` already carries (typed, or
 * already a defect when an earlier cleanup died), or when `isExpected`
 * recognizes it; anything else is an independent defect, raised through
 * `cleanupFailure`, which makes the primary failure a defect too.
 */
// The raw rejection is compared by identity with the primary failure's
// cause and otherwise raised as a defect, so it must not be wrapped.
// @effect-diagnostics unknownInEffectCatch:off
const rejoin = (
  pending: PromiseLike<unknown>,
  exit: Exit.Exit<unknown, unknown>,
  isExpected: (cause: unknown) => boolean,
  cleanupFailure: (cause: unknown) => unknown = (cause) => cause,
): Effect.Effect<void> =>
  Effect.tryPromise({ try: () => pending, catch: (cause) => cause }).pipe(
    Effect.catch((cause) =>
      isExpected(cause) ||
      (Exit.isFailure(exit) &&
        exit.cause.reasons.some((reason) => {
          const primary = Cause.isFailReason(reason)
            ? reason.error
            : Cause.isDieReason(reason) && reason.defect;
          return primary instanceof ModelError && primary.cause === cause;
        }))
        ? Effect.void
        : Effect.die(cleanupFailure(cause)),
    ),
    Effect.asVoid,
  );
// @effect-diagnostics unknownInEffectCatch:warning

/**
 * The request signal for a streamed body, with the body reader cancelled at
 * scope close. The cancel finalizer is registered before the signal's abort
 * finalizer, so LIFO order aborts the request before cancellation joins a
 * pending read. Cancel repeats an errored reader's original failure; only that
 * repeat (the abort reason, or the cause the primary failure already carries,
 * such as a transport error or a parser's rejection of a streamed event) is
 * dropped, and distinct cleanup defects stay in the scope's combined failure,
 * where Effect makes its typed failure a defect as well.
 */
export const readerAbortSignal = Effect.fn('transport.readerAbortSignal')(
  function* (
    reader: () => ReadableStreamDefaultReader<unknown> | undefined,
  ): Effect.fn.Return<AbortSignal, never, Scope.Scope> {
    yield* Effect.addFinalizer((exit) => {
      const body = reader();
      if (body === undefined) return Effect.void;
      return rejoin(body.cancel(), exit, (cause) =>
        isOwnAbort(cause, signal),
      ).pipe(Effect.ensuring(Effect.sync(() => body.releaseLock())));
    });
    const signal = yield* Effect.abortSignal;
    return signal;
  },
);

/**
 * Whether a promise rejected because Effect aborted `signal`: once it is
 * aborted, the abort reason itself (what `fetch` and a streamed body reject
 * with), an SDK's wrapper around it (OpenAI's `APIUserAbortError` carries it
 * as `cause`), the Google SDK's `APIUserAbortError`, which drops the reason
 * and is not exported, so only its name identifies it, or a bare
 * `AbortError` from a `fetch` that rejects with its own `DOMException`.
 */
const isOwnAbort = (cause: unknown, signal: AbortSignal): boolean =>
  signal.aborted &&
  (cause === signal.reason ||
    (cause instanceof Error &&
      (cause.cause === signal.reason ||
        cause.name === 'APIUserAbortError' ||
        cause.name === 'AbortError')));

/**
 * Run a promise-returning provider request under Effect's own abort signal,
 * rejoining the pending promise before the effect completes. On rejoin
 * failure, only the primary failure's own cause, or this request's own
 * abort ({@link isOwnAbort}), is dropped; anything else is an independent
 * defect.
 */
export function ownedAbortSafeRequest<A>(
  request: (signal: AbortSignal) => Promise<A>,
  classify: (cause: unknown) => ModelError,
): Effect.Effect<A, ModelError> {
  return Effect.suspend(() => {
    let started:
      | { readonly signal: AbortSignal; readonly pending: Promise<A> }
      | undefined;
    return Effect.tryPromise({
      try: (signal) => {
        const pending = request(signal);
        started = { signal, pending };
        return pending;
      },
      catch: classify,
    }).pipe(
      Effect.onExit((exit) => {
        if (started === undefined) return Effect.void;
        const { signal, pending } = started;
        return rejoin(
          pending,
          exit,
          (cause) => isOwnAbort(cause, signal),
          classify,
        );
      }),
    );
  });
}

/**
 * Refuses a request when an ambient `*_CUSTOM_HEADERS` override is set: those
 * headers would override the selected binding's credentials and protocol, so
 * the binding, not the environment, determines its request headers. Each
 * provider names its own environment variable and its own message.
 */
export const refuseAmbientHeaders = (
  envVar: string,
  message: string,
): Effect.Effect<void, ModelError> =>
  Effect.suspend(() =>
    process.env[envVar] ? Effect.fail(invalidRequest(message)) : Effect.void,
  );
