// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports - canonical model contract
import {
  ResolvedTurnSchema,
  TurnRequestSchema,
  type Model,
  type ResolvedTurn,
  type TurnRequest,
} from '../turn.js';
import { ModelError } from '../errors.js';
import { sameModelOrigin, type ModelOrigin } from '../protocol.js';

const invalidRequest = (message: string, cause?: Schema.SchemaError) =>
  new ModelError({ kind: 'invalid-request', message, ...(cause && { cause }) });

/**
 * Prepares a turn on the `origin` binding: revalidates the authored request,
 * refuses a continuation another protocol issued, a background turn on a
 * model without the `background` member and a forced tool the request does
 * not define, completes the request with the `controls` `resolve` builds,
 * and lowers it once with `lower`, so an unrepresentable
 * turn fails here rather than at transport. Every rejection is a typed
 * `ModelError`.
 */
export const resolveTurn = Effect.fn('llm.resolveTurn')(function* (
  request: TurnRequest,
  origin: ModelOrigin,
  background: Model['background'],
  resolve: (
    input: TurnRequest,
  ) => Effect.Effect<{ readonly controls: object }, ModelError>,
  lower: (turn: ResolvedTurn) => Effect.Effect<unknown, ModelError>,
) {
  const input = yield* Effect.mapError(
    Schema.decodeUnknownEffect(TurnRequestSchema)(request),
    (cause) => invalidRequest('The turn request is invalid.', cause),
  );
  if (
    input.continuation !== undefined &&
    input.continuation.origin.protocol !== origin.protocol
  )
    return yield* invalidRequest(
      'The continuation belongs to another protocol.',
    );
  if (input.mode === 'background' && background === undefined)
    return yield* invalidRequest('The model does not run background turns.');
  const toolChoice = input.toolChoice ?? 'auto';
  const tools = input.tools ?? [];
  if (toolChoice !== 'auto' && !tools.some((t) => t.name === toolChoice.name))
    return yield* invalidRequest(
      'The required tool must be present in the supplied definitions.',
    );
  const { controls } = yield* resolve(input);
  // A protocol without continuations drops the field as undeclared.
  const turn = yield* Schema.decodeUnknownEffect(ResolvedTurnSchema)({
    ...origin,
    mode: input.mode ?? 'foreground',
    system: input.system,
    messages: input.messages,
    tools,
    continuation: input.continuation,
    controls: { toolChoice, ...controls },
  }).pipe(
    Effect.mapError((cause) =>
      invalidRequest('The request resolves to no supported turn.', cause),
    ),
  );
  yield* lower(turn);
  return turn;
});

/**
 * `turn`, provided the `origin` binding prepared it for `mode`. The origin
 * comparison includes the protocol.
 */
export function boundTurn<
  P extends ResolvedTurn['protocol'],
  M extends ResolvedTurn['mode'],
>(
  turn: ResolvedTurn,
  origin: ModelOrigin & { readonly protocol: P },
  mode: M,
): Effect.Effect<Extract<ResolvedTurn, { protocol: P; mode: M }>, ModelError> {
  const bound = (
    candidate: ResolvedTurn,
  ): candidate is Extract<ResolvedTurn, { protocol: P; mode: M }> =>
    candidate.mode === mode && sameModelOrigin(candidate, origin);
  return bound(turn)
    ? Effect.succeed(turn)
    : Effect.fail(
        invalidRequest(
          'The prepared turn belongs to another model binding or execution mode.',
        ),
      );
}
