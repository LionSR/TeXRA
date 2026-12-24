// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import { Effect, Stream } from 'effect';

// Local imports - canonical model contract
import { TurnResultSchema, type TurnEvent, type TurnResult } from '../turn.js';
import { fillModelError, ModelError } from '../errors.js';
import { decodeWireOrFail, parseInboundToolArguments } from './transport.js';
import {
  appendToSlot,
  keyOf,
  restates,
  sameIdentity,
  type Part,
  type PartEvent,
  type Slot,
} from './parts.js';

/** What one assembly is told before its first part. */
export interface AssemblyOptions {
  readonly origin: TurnResult['requestedOrigin'];
  /** Names the provider in failures: "Anthropic", "The model". */
  readonly provider: string;
  /** A stateless Google stream may announce a response without a stored ID. */
  readonly allowMissingResponseId?: boolean;
  /**
   * The id of a response whose observation may begin after it started.
   * Deltas on a position never seen open are displayed. The snapshot
   * supplies the items the stream did not see close.
   */
  readonly observedResponseId?: string;
  /** What the codec adds to a completed turn: its continuation anchor. */
  readonly finalize?: (
    result: TurnResult,
  ) => Effect.Effect<TurnResult, ModelError>;
}

/** What the parts have established so far; one per response. */
interface Assembly {
  readonly options: AssemblyOptions;
  id: string | null | undefined;
  announced: boolean;
  usage: TurnResult['usage'];
  finish: Extract<PartEvent, { kind: 'finish' }> | undefined;
  readonly slots: Map<number, Slot>;
}
type Of<K extends PartEvent['kind']> = Extract<PartEvent, { kind: K }>;
/** One part emits at most one identity or delta. */
type Step = Effect.Effect<TurnEvent | void, ModelError>;

const fail = (turn: Assembly, what: string) =>
  Effect.fail(
    new ModelError({
      kind: 'provider-rejection',
      message: `${turn.options.provider} ${what}.`,
    }),
  );

/**
 * The id fills once and never changes. An empty id is observed, so it
 * cannot follow a real one, but identifies nothing; only `null` means the
 * event did not report it.
 */
function identify(turn: Assembly, event: Of<'identity'>): Step {
  if (turn.id != null && event.id != null && turn.id !== event.id)
    return fail(turn, 'changed the response identity');
  turn.id ||=
    event.id || (turn.options.allowMissingResponseId ? null : undefined);
  if (turn.announced || turn.id == null) return Effect.void;
  turn.announced = true;
  return Effect.succeed({
    kind: 'identified',
    providerResponseId: turn.id,
    requestedOrigin: turn.options.origin,
  });
}

function open(turn: Assembly, { index, part }: Of<'open'>): Step {
  const slot = turn.slots.get(index);
  if (slot === undefined) {
    turn.slots.set(index, { part, closed: false, streamedArguments: false });
    return Effect.void;
  }
  const known = slot.part;
  if (slot.closed || known?.kind !== 'local-call' || part.kind !== 'local-call')
    return fail(turn, 'reopened an output position');
  const merged = (left: string, right: string) =>
    left === '' || right === '' || left === right ? left || right : undefined;
  const providerCallId = merged(known.providerCallId, part.providerCallId);
  const name = merged(known.name, part.name);
  if (providerCallId === undefined || name === undefined)
    return fail(turn, 'changed a local tool-call identity');
  slot.part = { ...known, providerCallId, name };
  return Effect.void;
}

function append(turn: Assembly, event: Of<'append'>): Step {
  const { channel, text } = event;
  const slot = turn.slots.get(event.index);
  const accepted = slot
    ? appendToSlot(slot, event)
    : turn.options.observedResponseId !== undefined && channel !== 'arguments';
  if (!accepted)
    return fail(turn, 'emitted progress outside an open output item');
  return channel === 'arguments'
    ? Effect.void
    : Effect.succeed({
        kind: 'delta',
        part: channel === 'summary' ? 'reasoning' : channel,
        text,
      });
}

function evidence(turn: Assembly, event: Of<'evidence'>): Step {
  const slot = turn.slots.get(event.index);
  const part = slot?.part;
  if (
    slot?.closed !== false ||
    part?.kind !== 'reasoning' ||
    (part.evidence != null && !isDeepStrictEqual(part.evidence, event.evidence))
  )
    return fail(turn, 'changed or misplaced reasoning evidence');
  slot.part = { ...part, evidence: event.evidence };
  return Effect.void;
}

/** A completed item names itself, so its close may open its position. */
function close(turn: Assembly, { index, content }: Of<'close'>): Step {
  const slot =
    turn.slots.get(index) ??
    (content
      ? { part: content, closed: false, streamedArguments: false }
      : undefined);
  if (slot === undefined)
    return fail(turn, 'closed an output position that is not open');
  turn.slots.set(index, slot);
  const part = slot.part;
  // A repeated completion may restate its item, never change it.
  if (slot.closed)
    return content && part && restates(part, content)
      ? Effect.void
      : fail(turn, 'changed completed output content');
  if (content && part && !sameIdentity(part, content))
    return fail(turn, 'changed an output item identity');
  slot.part = content === undefined ? part : content;
  slot.closed = true;
  return Effect.void;
}

function finish(turn: Assembly, event: Of<'finish'>): Step {
  if (
    turn.finish !== undefined &&
    turn.finish.finishReason !== event.finishReason
  )
    return fail(turn, 'changed the finish reason');
  turn.finish = event;
  return Effect.void;
}

/** Content needs an identity, and only a close follows the finish. */
function step(turn: Assembly, event: PartEvent): Step {
  switch (event.kind) {
    case 'identity':
      return identify(turn, event);
    case 'usage':
      turn.usage = event.usage;
      return Effect.void;
    case 'finish':
      return finish(turn, event);
  }
  if (turn.id === undefined)
    return fail(turn, 'emitted content before its identity');
  if (turn.finish !== undefined && event.kind !== 'close')
    return fail(turn, 'emitted content after its terminal result');
  switch (event.kind) {
    case 'open':
      return open(turn, event);
    case 'append':
      return append(turn, event);
    case 'evidence':
      return evidence(turn, event);
    case 'close':
      return close(turn, event);
  }
}

/**
 * The content of a finished response. Each item's done event owns its
 * content. A stream that saw the whole response is the content, and its
 * snapshot may name only items the stream delivered; the terminal
 * snapshot is read only when no item streamed or the stream joined late (a
 * resumed observation), and then supplies the items the stream did not
 * close, each streamed item standing in for the snapshot entry it names.
 */
const finishedContent = Effect.fn('llm.finishedContent')(function* (
  turn: Assembly,
  snapshot: readonly Part[] | undefined,
) {
  const partial = turn.options.observedResponseId !== undefined;
  const streamed = [...turn.slots].toSorted(([left], [right]) => left - right);
  if (!partial && streamed.some(([index], ordinal) => index !== ordinal))
    return yield* fail(turn, 'omitted an output position');
  const parts = streamed.flatMap(([, slot]) => (slot.part ? [slot.part] : []));
  const names = (list: readonly Part[]) => new Set(list.map(keyOf));
  if (snapshot === undefined || (!partial && streamed.length > 0)) {
    if (streamed.some(([, slot]) => !slot.closed))
      return yield* fail(turn, 'left an output item unfinished');
    // An item only the snapshot names never streamed: never drop it quietly.
    const delivered = names(parts);
    if (snapshot?.some((item) => !delivered.has(keyOf(item))))
      return yield* fail(turn, 'returned a snapshot beyond its output');
    return parts;
  }
  const named = names(snapshot);
  if (parts.some((part) => !named.has(keyOf(part))))
    return yield* fail(turn, 'returned a snapshot that omits its output');
  // One item per name on each side, so the match below is one-to-one and a
  // repeated call can never dispatch twice.
  if (named.size < snapshot.length || names(parts).size < parts.length)
    return yield* fail(turn, 'repeated an output item');
  const done = new Map(
    streamed.flatMap(([, slot]) =>
      slot.closed && slot.part ? [[keyOf(slot.part), slot.part] as const] : [],
    ),
  );
  return snapshot.map((item) => done.get(keyOf(item)) ?? item);
});

/** The completed turn, once the parts have ended. */
const complete = Effect.fn('llm.completeTurn')(function* (turn: Assembly) {
  if (turn.id === undefined || turn.finish === undefined)
    return yield* fail(turn, 'ended without an identified terminal result');
  const { finishReason, snapshot = [] } = turn.finish;
  // A response cut short while it called tools may have lost arguments or
  // further calls, so none of it runs. The same request would stop there again.
  if (
    (finishReason === 'length' || finishReason === 'content-filter') &&
    [...[...turn.slots.values()].map((slot) => slot.part), ...snapshot].some(
      (part) => part?.kind === 'local-call',
    )
  )
    return yield* new ModelError({
      kind: 'provider-rejection',
      message: `${turn.options.provider} ${
        finishReason === 'length'
          ? 'reached its output limit'
          : 'was stopped by a content filter'
      } while calling tools, so none of the response was used.`,
      retryable: false,
    });
  const content = yield* finishedContent(turn, turn.finish.snapshot);
  // Read here, not at the close, so a call cut short fails as that first.
  for (const part of content)
    if (part.kind === 'local-call')
      yield* parseInboundToolArguments(
        part.argumentsText,
        turn.options.provider,
      );
  const calls = content.some((part) => part.kind === 'local-call');
  const reason = finishReason ?? (calls ? 'tool-calls' : 'stop');
  // A tool-call finish names calls, and a plain stop leaves none.
  if (
    (reason === 'tool-calls' || reason === 'stop') &&
    calls !== (reason === 'tool-calls')
  )
    return yield* fail(turn, 'returned inconsistent tool calls and finish');
  return yield* decodeWireOrFail(
    TurnResultSchema,
    `${turn.options.provider} returned inconsistent completed content.`,
    {
      providerResponseId: turn.id,
      requestedOrigin: turn.options.origin,
      content,
      finishReason: reason,
      usage: turn.usage,
    },
  );
});

/** One assembly per subscription, ending in the validated completed turn. */
export const assembleTurn = (
  batches: Stream.Stream<readonly PartEvent[], ModelError>,
  options: AssemblyOptions,
): Stream.Stream<TurnEvent, ModelError> =>
  Stream.suspend(() => {
    const turn: Assembly = {
      options,
      id: options.observedResponseId,
      announced: false,
      usage: null,
      finish: undefined,
      slots: new Map(),
    };
    const progress = batches.pipe(
      Stream.mapEffect(
        Effect.fnUntraced(function* (parts) {
          const events: TurnEvent[] = [];
          for (const part of parts) {
            const event = yield* step(turn, part);
            if (event) events.push(event);
          }
          // Only the completion reports an observation's terminal snapshot.
          return options.observedResponseId !== undefined && turn.finish
            ? []
            : events;
        }),
      ),
      Stream.flattenIterable,
    );
    return Stream.concat(
      progress,
      Stream.fromEffect(
        complete(turn).pipe(
          // The provider billed the response even when it cannot be used.
          Effect.mapError((error) =>
            fillModelError(error, { usage: turn.usage ?? undefined }),
          ),
          Effect.flatMap(options.finalize ?? Effect.succeed),
          Effect.map((result): TurnEvent => ({ kind: 'completed', result })),
        ),
      ),
    );
  });
