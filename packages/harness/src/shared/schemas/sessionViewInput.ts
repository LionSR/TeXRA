/**
 * The inputs a `SessionView` is built from besides the durable rows
 * themselves: the read a durable row came from, live text chunks, the local
 * runtime snapshot, the transcript subscription set, and the replay and
 * drain markers. None carries a seq.
 */
import { Schema } from 'effect';

import { ModelFailureSchema } from './errors';
import { RunIdSchema } from './identifiers';
import { PendingRequestSchema } from './request';
import {
  CommitOrdinalSchema,
  DisplayRowSchema,
  type DisplayRow,
} from './sessionEvent';
import { StreamKindSchema } from './log';
import { NonNegativeIntSchema, PositiveIntSchema } from './nonNegativeInt';

/**
 * The read that delivered a durable row: the cold listing, one
 * aggregate's history, or the tail. The closing `drained` advances `cursor`.
 */
const EventInputSchema = Schema.TaggedStruct('event', {
  read: Schema.Literals(['listing', 'aggregate', 'all']),
  event: DisplayRowSchema,
});

/**
 * A live text delta for one row, carrying its own offsets into the row's
 * live text: the transient analogue of `seq`.
 * The view ignores a chunk whose `to` is not past the text it holds,
 * otherwise truncates at `from` and appends, so a redelivery in any order is
 * a no-op, a `from: 0` chunk replaces the row, and two adjacent chunks merge
 * into one exactly. A model's stream names its `kind`, which opens its row,
 * and `ended` once it ended with nothing to fill that row, which closes it
 * on the text it holds. Never durable, never a seq.
 */
const TextChunkSchema = Schema.TaggedStruct('chunk', {
  runId: RunIdSchema,
  rowId: Schema.String,
  from: NonNegativeIntSchema,
  to: PositiveIntSchema,
  text: Schema.String,
  kind: Schema.optional(StreamKindSchema),
  ended: Schema.optional(Schema.Literal(true)),
});
export type TextChunk = typeof TextChunkSchema.Type;

/**
 * The aggregates whose transcripts the view holds, each with the seq its
 * history is read from, inclusive. Every value of the set is a view input: an
 * aggregate entering it starts at `fromSeq`, one leaving it loses its
 * transcript and its read position.
 */
const TranscriptSubscriptionSchema = Schema.Struct({
  id: RunIdSchema,
  fromSeq: NonNegativeIntSchema,
});
/** A run whose transcript the view holds, and the seq its history is read
 *  from (`TranscriptSubscriptionSchema`). */
export type TranscriptSubscription =
  (typeof TranscriptSubscriptionSchema)['Type'];

/** Where a view resumes reading. Each transcript has its own sequence
 *  position, independent of the session's commit cursor. Resume with
 *  the revision from the local snapshot of the last complete batch. */
export const SessionSubscriptionSchema = Schema.Struct({
  cursor: CommitOrdinalSchema,
  revision: Schema.optional(Schema.NonEmptyString),
  aggregates: Schema.Array(TranscriptSubscriptionSchema),
});
/** The request a session, a service or a renderer makes for view inputs. */
export type SessionSubscription = typeof SessionSubscriptionSchema.Type;

/** A failed model call its run is about to send again by itself. No row
 *  records it: a call's attempts are its process's. */
export const ModelRetrySchema = Schema.Struct({
  runId: RunIdSchema,
  failure: ModelFailureSchema,
  /** Which automatic retry comes next, of how many the call has. */
  attempt: PositiveIntSchema,
  of: PositiveIntSchema,
  /** When it is sent, in epoch milliseconds. */
  at: Schema.Int,
});
/** A failed model call about to be sent again ({@link ModelRetrySchema}). */
export type ModelRetry = typeof ModelRetrySchema.Type;

/**
 * The history this process opened and the live facts absent from its rows.
 * The registry names the runs a launch here holds. An unfinished run
 * outside that set is interrupted. The requests are the questions awaiting a person.
 */
const LocalInputSchema = Schema.TaggedStruct('local', {
  /** A repair changes the revision, preserving the history. */
  historyId: Schema.optional(Schema.NonEmptyString),
  revision: SessionSubscriptionSchema.fields.revision,
  runsHere: Schema.Array(RunIdSchema),
  requests: Schema.Array(PendingRequestSchema),
  /** The model calls waiting to be sent again, one per run. */
  retrying: Schema.optionalKey(Schema.Array(ModelRetrySchema)),
  /** Roots whose conversations another connected client controls. */
  controlledElsewhere: Schema.optionalKey(Schema.Array(RunIdSchema)),
});
/** The local snapshot ({@link LocalInputSchema}) without its tag. */
export type LocalSnapshot = Omit<typeof LocalInputSchema.Type, '_tag'>;

/** One input of the session view, as the reader orders them: what a frame
 *  carries across a wire. */
export const SessionViewInputSchema = Schema.Union([
  EventInputSchema,
  TextChunkSchema,
  LocalInputSchema,
  Schema.TaggedStruct('subscriptions', {
    set: Schema.Array(TranscriptSubscriptionSchema),
  }),
  /** The listing names every open run. Discard any others held by the view. */
  Schema.TaggedStruct('replay.complete', {}),
  /** The finite tail read has completed, including any removals. */
  Schema.TaggedStruct('drained', { cursor: CommitOrdinalSchema }),
]);
/** One input of the session view ({@link SessionViewInputSchema}). */
export type SessionViewInput = typeof SessionViewInputSchema.Type;

/**
 * A cold read as the view's inputs, in the reader's order: the local
 * snapshot, before the rows it describes (a run applied
 * before it reads as held by nothing, and the transcript rows an unheld run
 * finishes stay finished once it is known held); the listing; the
 * subscription set; the subscribed aggregates' rows; and the marker. The live
 * reader and an exported trace both answer a subscribe with it.
 */
export function replayInputs(read: {
  readonly local: Omit<Extract<SessionViewInput, { _tag: 'local' }>, '_tag'>;
  readonly listing: readonly DisplayRow[];
  readonly subscriptions: readonly TranscriptSubscription[];
  readonly aggregateRows: readonly DisplayRow[];
}): SessionViewInput[] {
  const inputs: SessionViewInput[] = [{ _tag: 'local', ...read.local }];
  for (const event of read.listing)
    inputs.push({ _tag: 'event', read: 'listing', event });
  inputs.push({ _tag: 'subscriptions', set: [...read.subscriptions] });
  for (const event of read.aggregateRows)
    inputs.push({ _tag: 'event', read: 'aggregate', event });
  inputs.push({ _tag: 'replay.complete' });
  return inputs;
}
