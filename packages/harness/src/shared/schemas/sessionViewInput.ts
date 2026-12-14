/**
 * The inputs a `SessionView` is built from besides the durable rows
 * themselves: the read a durable row came from, live text chunks, the local
 * runtime snapshot, the transcript subscription set, and the replay and
 * drain markers. None carries a seq.
 */
import { Schema } from 'effect';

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
 * aggregate's history, or the tail. Only a tail row advances `cursor`.
 */
const EventInputSchema = Schema.TaggedStruct('event', {
  read: Schema.Literals(['listing', 'aggregate', 'all']),
  event: DisplayRowSchema,
});

/**
 * A live text delta for one row, carrying its own offsets into the row's
 * in-flight text: the transient analogue of `seq`.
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
 * Why a run's banner speaks, as a key and the data its words need; the
 * app's `@ui/copy/runStatus` words it: its end lost its result. An
 * interrupted run is read from its `holder` and `outcome`, not from a
 * notice.
 */
export const RunNoticeSchema = Schema.Struct({
  kind: Schema.Literal('lost'),
  message: Schema.String,
});

/**
 * The aggregates whose transcripts the view holds, each with the seq its
 * history is read from. Every value of the set is a view input: an
 * aggregate entering it gets its `transcriptSeq` entry, one leaving it loses
 * its transcript.
 */
export const TranscriptSubscriptionSchema = Schema.Struct({
  id: RunIdSchema,
  fromSeq: NonNegativeIntSchema,
});
/** A run whose transcript the view holds, and the seq its history is read
 *  from (`TranscriptSubscriptionSchema`). */
export type TranscriptSubscription =
  (typeof TranscriptSubscriptionSchema)['Type'];

/** Where a view resumes reading. Each transcript has its own sequence
 *  position, independent of the session's commit cursor. */
export const SessionSubscriptionSchema = Schema.Struct({
  cursor: CommitOrdinalSchema,
  aggregates: Schema.Array(TranscriptSubscriptionSchema),
});
/** The request a session, a service or a renderer makes for view inputs. */
export type SessionSubscription = typeof SessionSubscriptionSchema.Type;

/**
 * Existence for exactly the scope a finite read checked: a checked
 * aggregate absent from `present` no longer exists.
 */
const ExistenceReconciliationSchema = Schema.Struct({
  checkedAggregateIds: Schema.Array(RunIdSchema),
  present: Schema.Array(RunIdSchema),
});
export type ExistenceReconciliation =
  (typeof ExistenceReconciliationSchema)['Type'];

/**
 * What the process that runs a session knows that the rows cannot say: the
 * runs a launch there holds, written by the session's run registry (a run
 * that has not ended and is not among them is interrupted), and the
 * requests their calls wait on a person for, written by the session's
 * approvals. Neither is stored.
 */
const LocalInputSchema = Schema.TaggedStruct('local', {
  runsHere: Schema.Array(RunIdSchema),
  requests: Schema.Array(PendingRequestSchema),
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
  /** Cold reads have completed; reconcile existence without adopting a later cursor. */
  Schema.TaggedStruct('replay.complete', {
    existence: ExistenceReconciliationSchema,
  }),
  /** A finite tail read has completed, including rows no longer materialized. */
  Schema.TaggedStruct('drained', {
    cursor: CommitOrdinalSchema,
    existence: ExistenceReconciliationSchema,
  }),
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
  readonly existence: Extract<
    SessionViewInput,
    { _tag: 'replay.complete' }
  >['existence'];
}): SessionViewInput[] {
  return [
    { _tag: 'local', ...read.local },
    ...read.listing.map((event) => ({
      _tag: 'event' as const,
      read: 'listing' as const,
      event,
    })),
    { _tag: 'subscriptions', set: [...read.subscriptions] },
    ...read.aggregateRows.map((event) => ({
      _tag: 'event' as const,
      read: 'aggregate' as const,
      event,
    })),
    { _tag: 'replay.complete', existence: read.existence },
  ];
}
