// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports - canonical model contract
import {
  TurnControlsSchema,
  TurnRequestSchema,
  type Model,
  type ModelConfiguration,
  type ResolvedTurn,
  type TurnRequest,
} from '../turn.js';
import { ModelError } from '../errors.js';
import { sameModelOrigin, type ModelOrigin } from '../protocol.js';

const invalidRequest = (message: string, cause?: Schema.SchemaError) =>
  new ModelError({ kind: 'invalid-request', message, ...(cause && { cause }) });

/**
 * Check the caller's request and the controls the binding resolves for it.
 * A request the protocol cannot represent fails here, before transport.
 */
export const resolveTurn = Effect.fn('llm.resolveTurn')(function* (
  request: TurnRequest,
  origin: ModelOrigin,
  background: Model['background'],
  controls: (input: TurnRequest) => ModelConfiguration['defaults'],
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
  // A protocol without continuations drops the field as undeclared.
  const resolved = yield* Schema.decodeUnknownEffect(TurnControlsSchema)({
    ...origin,
    mode: input.mode ?? 'foreground',
    continuation: input.continuation,
    controls: { toolChoice, ...controls(input) },
  }).pipe(
    Effect.mapError((cause) =>
      invalidRequest('The request resolves to no supported turn.', cause),
    ),
  );
  const turn = {
    ...resolved,
    system: input.system,
    messages: input.messages,
    tools,
  };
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
