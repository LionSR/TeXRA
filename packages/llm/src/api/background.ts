// Third-party imports
import {
  Clock,
  Duration,
  Effect,
  Predicate,
  Ref,
  Result,
  Schedule,
  Schema,
  type Scope,
  Stream,
} from 'effect';

// Local imports - canonical model contract
import { CountSchema, sameModelOrigin, type ModelOrigin } from '../protocol.js';
import type {
  BackgroundSubmission,
  Model,
  ResolvedTurn,
  TurnEvent,
  TurnResult,
} from '../turn.js';
import {
  fillModelError,
  ModelError,
  RemoteOperationSchema,
  type ModelErrorFields,
  type RemoteOperation,
  invalidRequest,
} from '../errors.js';
import { boundTurn } from './turnInput.js';

/** The operation `input` names, provided it belongs to the `origin` binding. */
const boundOperation = Effect.fn('llm.boundOperation')(function* (
  input: RemoteOperation,
  origin: ModelOrigin,
) {
  const parsed = Schema.decodeUnknownResult(RemoteOperationSchema)(input);
  if (
    !Result.isSuccess(parsed) ||
    !sameModelOrigin(parsed.success.origin, origin)
  )
    return yield* invalidRequest(
      'The remote operation belongs to another model binding.',
    );
  return parsed.success;
});

/** What a call has learned about its remote work: the fields a failure is
 *  filled with. */
type Learned = Partial<ModelErrorFields>;

/** A failure filled with what the call learned. */
const filled =
  (learned: Ref.Ref<Learned>) =>
  (error: ModelError): ModelError =>
    fillModelError(error, Ref.getUnsafe(learned));

// A rejection fails the submit itself. Reading a finished reply can fail
// too, but the provider has already done the work in that case.
type Submission =
  | Extract<BackgroundSubmission, { kind: 'accepted' }>
  | {
      readonly kind: 'completed';
      readonly result: Effect.Effect<TurnResult, ModelError>;
    };

/**
 * The `background` member over one provider's wire. `submit` sends the turn
 * and returns its receipt or an immediate result; `observe` polls a
 * snapshot (undefined while the work runs) or streams the events; `cancel`
 * returns the status the provider reports; `finalize` anchors a completed
 * result's continuation. Each records what it learns from the provider in
 * `learned`, and every failure is filled from it.
 *
 * Interrupting a call stops only its local request. It never cancels the
 * remote work, whose receipt may not have been delivered yet.
 */
export function backgroundLifecycle<
  P extends RemoteOperation['origin']['protocol'],
>(wire: {
  readonly origin: ModelOrigin & { readonly protocol: P };
  readonly submit: (
    turn: Extract<ResolvedTurn, { protocol: P; mode: 'background' }>,
    learned: Ref.Ref<Learned>,
  ) => Effect.Effect<Submission, ModelError, Scope.Scope>;
  readonly observe:
    | {
        readonly poll: (
          operation: RemoteOperation,
        ) => Effect.Effect<TurnResult | undefined, ModelError>;
      }
    | {
        readonly stream: (
          operation: RemoteOperation,
          learned: Ref.Ref<Learned>,
        ) => Stream.Stream<TurnEvent, ModelError>;
      };
  readonly cancel: (
    operation: RemoteOperation,
    learned: Ref.Ref<Learned>,
  ) => Effect.Effect<string, ModelError, Scope.Scope>;
  readonly finalize: (
    turn: Extract<ResolvedTurn, { protocol: P; mode: 'background' }>,
    result: TurnResult,
  ) => Effect.Effect<TurnResult, ModelError>;
}): NonNullable<Model['background']> {
  const { origin } = wire;

  const submit = Effect.fn('llm.background.submit')(function* (
    input: ResolvedTurn,
  ) {
    const turn = yield* boundTurn(input, origin, 'background');
    const learned = yield* Ref.make<Learned>({});
    const submission = yield* Effect.scoped(wire.submit(turn, learned)).pipe(
      Effect.mapError(filled(learned)),
    );
    if (submission.kind === 'accepted') return submission;
    const result = yield* submission.result.pipe(
      Effect.flatMap((result) => wire.finalize(turn, result)),
      Effect.mapError(
        (error) =>
          new ModelError({
            ...Ref.getUnsafe(learned),
            ...error,
            message: error.message,
            cause: error.cause,
            retryable: false,
          }),
      ),
    );
    return { kind: 'completed' as const, result };
  });

  const observe: NonNullable<Model['background']>['observe'] = (
    input,
    claimed,
    deadlineAtMs,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const turn = yield* boundTurn(input, origin, 'background');
        const operation = yield* boundOperation(claimed, origin);
        const learned = yield* Ref.make<Learned>({
          operation,
        });
        const parsed = Schema.decodeUnknownResult(CountSchema)(deadlineAtMs);
        if (!Result.isSuccess(parsed))
          return yield* new ModelError({
            kind: 'invalid-request',
            message: 'The observation deadline is invalid.',
            cause: parsed.failure,
            operation,
          });
        // Consumer delay and earlier observations consume the original deadline.
        const remaining = Duration.millis(
          parsed.success - (yield* Clock.currentTimeMillis),
        );
        const deadline = new ModelError({
          kind: 'transport',
          message: 'The original observation deadline has expired.',
        });
        if (!Duration.isPositive(remaining))
          return yield* filled(learned)(deadline);
        const events =
          'poll' in wire.observe
            ? Stream.concat(
                Stream.succeed<TurnEvent>({
                  kind: 'identified',
                  providerResponseId: operation.providerResponseId,
                  requestedOrigin: origin,
                }),
                Stream.fromEffect(
                  Effect.repeat(wire.observe.poll(operation), {
                    schedule: Schedule.spaced('5 seconds'),
                    until: Predicate.isNotUndefined,
                  }),
                ).pipe(
                  // The repeat ends only on the snapshot of finished work.
                  Stream.filter(Predicate.isNotUndefined),
                  Stream.map((result): TurnEvent => ({
                    kind: 'completed',
                    result,
                  })),
                ),
              )
            : wire.observe.stream(operation, learned);
        return events.pipe(
          Stream.mapEffect((event): Effect.Effect<TurnEvent, ModelError> =>
            event.kind === 'completed'
              ? Effect.map(wire.finalize(turn, event.result), (result) => ({
                  ...event,
                  result,
                }))
              : Effect.succeed(event),
          ),
          Stream.interruptWhen(
            Effect.sleep(remaining).pipe(Effect.andThen(Effect.fail(deadline))),
          ),
          Stream.mapError(filled(learned)),
        );
      }),
    );

  const cancel = Effect.fn('llm.background.cancel')(function* (
    input: RemoteOperation,
  ) {
    const operation = yield* boundOperation(input, origin);
    const learned = yield* Ref.make<Learned>({ operation });
    return yield* Effect.scoped(wire.cancel(operation, learned)).pipe(
      // Only `cancelled` confirms the work stopped. Any other status (still
      // queued or running, or a terminal outcome reached first) leaves the
      // operation observable, so it fails rather than let the caller retire it.
      Effect.flatMap((status) =>
        status === 'cancelled'
          ? Effect.void
          : Effect.fail(
              new ModelError({
                kind: 'provider-rejection',
                retryable: false,
                message: `The background response ${operation.providerResponseId} was not cancelled; it is ${status}.`,
              }),
            ),
      ),
      Effect.mapError(filled(learned)),
    );
  });

  return Object.freeze({ submit, observe, cancel });
}
