// Third-party imports
import {
  Array as Arr,
  Effect,
  Predicate,
  Record,
  Result,
  Schema,
  Struct,
} from 'effect';

// Local imports - canonical model contract
import {
  TurnControlsSchema,
  TurnRequestSchema,
  type ModelConfiguration,
  type ResolvedTurn,
  type TurnRequest,
} from '../turn.js';
import { PreparedHistorySchema } from '../message.js';
import type { AssemblyOptions } from './assembleTurn.js';
import { carryPrefix } from './continuation.js';
import type { FileIdFor, FileSource, UploadCache } from './uploadCache.js';
import { invalidRequest, ModelError } from '../errors.js';
import { sameModelOrigin, type ModelOrigin } from '../protocol.js';

type Messages = ResolvedTurn['messages'];
type Completion = Pick<AssemblyOptions, 'finalize'>;
type BoundTurn<
  P extends ResolvedTurn['protocol'],
  M extends ResolvedTurn['mode'] = ResolvedTurn['mode'],
> = Extract<ResolvedTurn, { protocol: P; mode: M }>;

// Only preparation and restoration own their inputs. A caller may edit parts
// of a restored turn while its request or background observation is pending.
const snapshots = new WeakSet<ResolvedTurn>();

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    value.forEach(freeze);
  } else if (Predicate.isObject(value)) {
    for (const key in value) if (Object.hasOwn(value, key)) freeze(value[key]);
  }
  Object.freeze(value);
}

// Tool parameters can contain nested JSON owned by the caller. Copy and
// freeze them in one pass so they cannot change between checking and use.
const jsonArray: (input: Schema.Json) => input is Schema.JsonArray =
  Array.isArray;
function immutableJson<T extends Schema.Json>(value: T): T;
function immutableJson(value: Schema.Json): Schema.Json {
  if (typeof value !== 'object' || value === null) return value;
  return Object.freeze(
    jsonArray(value)
      ? value.map(immutableJson)
      : Record.map(value, immutableJson),
  );
}

const decode = Schema.decodeUnknownEffect(TurnRequestSchema);
const fullRequest = (request: TurnRequest) =>
  Effect.map(decode(request), (input) => {
    freeze(input.messages);
    carryPrefix(input.messages);
    return { input, prefix: undefined };
  });
const decodeOptions = Schema.decodeUnknownEffect(
  TurnRequestSchema.mapFields(Struct.omit(['messages'])),
);
const decodeHistory = Schema.decodeUnknownEffect(PreparedHistorySchema);

/** A reply from this model survives replay. Other additions can join two
 *  user messages or change how the last instruction in the prefix is sent. */
export function replayPrefix<T>(
  turn: ResolvedTurn,
  previous: Messages | undefined,
  encoded: T | undefined,
) {
  if (!previous || encoded === undefined) return undefined;
  const next = turn.messages[previous.length];
  return !next ||
    (next.role === 'assistant' && sameModelOrigin(next.origin, turn))
    ? { length: previous.length, value: encoded }
    : undefined;
}

/** Prepare a binding's semantic input and the exact protocol request it
 *  has to accept before transport. Only the binding that made the request
 *  can send it directly. Restored turns lower from their recorded input. */
export function turnInputs<P extends ResolvedTurn['protocol'], Wire, Encoded>(
  origin: ModelOrigin & { readonly protocol: P },
  background: boolean,
  controls: (input: TurnRequest) => ModelConfiguration['defaults'],
  uploads: UploadCache | null,
  lower: (
    turn: BoundTurn<P>,
    fileIdFor: FileIdFor,
    previous?: Messages,
    encoded?: Encoded,
  ) => Effect.Effect<
    Wire & Completion & { readonly encoded?: Encoded },
    ModelError
  >,
) {
  const prepared = new WeakMap<
    ResolvedTurn,
    Completion & {
      request?: { value: Wire; files: Map<FileSource, string | null> };
    }
  >();
  const fileIds = uploads?.fileIds ?? Effect.succeed(() => null);
  // Only the latest prepared messages can extend. Replace their weak
  // mapping so that even a caller keeping every turn retains just one
  // encoding for reuse. Each pending turn still owns its exact request.
  let last: WeakRef<Messages> | undefined;
  let encoded: WeakMap<Messages, Encoded> | undefined;
  const prepareTurn = Effect.fn('llm.resolveTurn')(function* (
    request: TurnRequest,
  ) {
    const previous = last?.deref();
    const earlier = encoded;
    const { input, prefix } = yield* Effect.gen(function* () {
      const history = request?.messages;
      if (
        !previous ||
        !Arr.isArray(history) ||
        !Object.hasOwn(request, 'messages') ||
        previous.length > history.length
      )
        return yield* fullRequest(request);
      // A caller can replace any entry. Compare against the private copy
      // that will become the next snapshot, then append only validated input.
      const copy = previous === history ? undefined : [...previous];
      if (copy && !copy.every((message, index) => history[index] === message))
        return yield* fullRequest(request);

      const options = yield* decodeOptions(request);
      let messages = previous;
      if (copy && previous.length !== history.length) {
        // A prepared history has no unanswered tool calls. An extension is
        // therefore valid exactly when the added group is valid on its own.
        const added = yield* Effect.result(
          decodeHistory(
            Array.from(
              { length: history.length - previous.length },
              (_, i) => history[previous.length + i],
            ),
          ),
        );
        // Only an invalid suffix needs the original message indices.
        if (Result.isFailure(added)) return yield* fullRequest(request);
        for (const message of added.success) {
          freeze(message);
          copy.push(message);
        }
        messages = Object.freeze(copy);
        carryPrefix(messages, previous);
      }
      return { input: { ...options, messages }, prefix: previous };
    }).pipe(
      Effect.mapError((cause) =>
        invalidRequest('The turn request is invalid.', cause),
      ),
    );
    if (
      input.continuation !== undefined &&
      input.continuation.origin.protocol !== origin.protocol
    )
      return yield* invalidRequest(
        'The continuation belongs to another protocol.',
      );
    if (input.mode === 'background' && !background)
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
    freeze(resolved);
    const snapshot = Object.freeze({
      ...resolved,
      system: input.system,
      messages: input.messages,
      tools: immutableJson(tools),
    });
    snapshots.add(snapshot);
    const turn = yield* boundTurn(snapshot, origin, resolved.mode);
    const files = new Map<FileSource, string | null>();
    const lookup = yield* fileIds;
    const value = yield* lower(
      turn,
      (file) => {
        const fileId = lookup(file);
        files.set(file, fileId);
        return fileId;
      },
      prefix,
      prefix && earlier?.get(prefix),
    );
    prepared.set(turn, { request: { value, files }, finalize: value.finalize });
    last = new WeakRef(turn.messages);
    // A stored response can send just a suffix. A file id can expire
    // or replace inline bytes. Neither makes a reusable full input.
    encoded =
      files.size ||
      value.encoded === undefined ||
      ('store' in turn.controls && turn.controls.store)
        ? undefined
        : new WeakMap([[turn.messages, value.encoded]]);
    return turn;
  });
  // The first send consumes the request, or the first result if another
  // process sent it. Later observations need only the completion function.
  const take = (turn: ResolvedTurn) => {
    const saved = prepared.get(turn);
    if (saved?.request) {
      if (turn.mode === 'background')
        prepared.set(turn, { finalize: saved.finalize });
      else prepared.delete(turn);
    }
    return saved;
  };
  const wire = Effect.fnUntraced(function* (
    input: ResolvedTurn,
    mode: ResolvedTurn['mode'],
  ) {
    const turn = yield* boundTurn(input, origin, mode);
    const lookup = yield* fileIds;
    const ready = take(turn)?.request;
    if (!ready) {
      const prior = encoded?.get(turn.messages);
      return yield* lower(
        turn,
        lookup,
        prior === undefined ? undefined : turn.messages,
        prior,
      );
    }
    // An upload may have finished, or its id expired, since preparation.
    for (const [file, id] of ready.files)
      if (lookup(file) !== id) return yield* lower(turn, lookup);
    return ready.value;
  });
  return {
    prepareTurn,
    wire,
    preparedFinalizer: (turn: ResolvedTurn) => take(turn)?.finalize,
  };
}

/**
 * Capture the turn once for both the request and its continuation. Prepared
 * turns and the private copy made on restoration are already safe to reuse.
 */
export const boundTurn = Effect.fnUntraced(function* <
  P extends ResolvedTurn['protocol'],
  M extends ResolvedTurn['mode'],
>(
  input: ResolvedTurn,
  origin: ModelOrigin & { readonly protocol: P },
  mode: M,
): Effect.fn.Return<BoundTurn<P, M>, ModelError> {
  const turn = snapshots.has(input)
    ? input
    : yield* Effect.try({
        try: () => {
          const snapshot = structuredClone(input);
          snapshots.add(snapshot);
          return snapshot;
        },
        catch: (cause) =>
          invalidRequest('The restored turn cannot be copied.', cause),
      });
  const bound = (candidate: ResolvedTurn): candidate is BoundTurn<P, M> =>
    candidate.mode === mode && sameModelOrigin(candidate, origin);
  if (!bound(turn))
    return yield* invalidRequest(
      'The prepared turn belongs to another model binding or execution mode.',
    );
  return turn;
});
