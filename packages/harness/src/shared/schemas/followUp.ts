/**
 * One follow-up: input put on a run's queue and read at its next turn
 * boundary. Every producer (the user's composer, a child's report, a
 * parent's or peer's message, the run's own note for a later time) writes
 * this one row, so messaging between runs and subagent reporting are the
 * same row: a message's text, or a child's report as its typed delivery.
 */
import { Schema, Struct } from 'effect';

import { DELIVERY_FAMILY_PATTERN } from '@shared/deliveryTags';
import { formatSpendUsd } from '@utils/text/stringUtils';
import { ActivatedSkillsSchema } from './activeSkills';
import { MessageSourceSchema } from './agentConfig';
import { RunIdSchema } from './identifiers';
import { RUN_OUTCOME, type RunOutcome } from './run';
import { ProcessExitSchema, type RunStopReason } from './runRecords';
import { ScriptDeliverySummarySchema } from './scriptDelivery';
import { StoredMediaSchema } from './historyMessage';
import { TokenUsageStatsSchema } from './usage';

/**
 * Who put the input on the run. A run names only itself: where it stands
 * relative to the recipient changes nothing about how its message is read.
 */
export const FollowUpSenderSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('user'),
    /** The service that delivered this message. Omitted for local input. */
    source: Schema.optional(MessageSourceSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('run'),
    runId: RunIdSchema,
    /** A link requires the sender's identity when the message was sent.
     *  A source known only by name can still be displayed. */
    uid: Schema.optional(Schema.String.check(Schema.isUUID())),
    /** Set when the sender is a run of another project: that project's
     *  name (`projectName`) and the sender's there. Its id names no run here. */
    elsewhere: Schema.optional(
      Schema.Struct({ project: Schema.String, label: Schema.String }),
    ),
  }),
  /** The run itself, earlier: a note it arranged to read at a later time
   *  (the `wake` tool). The row is queued when the run asks and is not read
   *  before `due`, in epoch milliseconds (the input rules in
   *  `FollowUpReader.ts`). */
  Schema.Struct({ kind: Schema.Literal('self'), due: Schema.Int }),
]);
/** Who sent a run a follow-up message. */
export type FollowUpSender = typeof FollowUpSenderSchema.Type;

/**
 * A child run's report to its parent: its family and run, then the facts its
 * driver chose, each optional. `formatDelivery` renders them, in this order,
 * as the XML envelope its parent's model reads: `<family>-result`, or
 * `<family>-error` for one that carries `message`. Every surface shows the
 * same facts summarized (`followUpDisplay`), never the XML.
 */
export const ChildRunDeliverySchema = Schema.Struct({
  /** The envelope's family (`subagent`, a plugin's `codex`). */
  family: Schema.String.check(
    Schema.isPattern(new RegExp(`^${DELIVERY_FAMILY_PATTERN}$`)),
  ),
  runId: Schema.String,
  /** The attributes after `id`, in order (`agent`, `status`, `command`,
   *  a plugin's `prompt` and `thread-id`, …); an absent one is left out. */
  attributes: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  ),
  /** How a background command exited. */
  exit: Schema.optional(ProcessExitSchema),
  /** How long the child ran, in milliseconds (`formatWallTime` words it). */
  wallTimeMs: Schema.optional(Schema.Finite),
  /** A turn's or a script's answer, inline; an empty one reads
   *  `(no response)`. */
  response: Schema.optional(Schema.String),
  usage: Schema.optional(
    TokenUsageStatsSchema.mapFields(
      Struct.pick(['inputTokens', 'outputTokens']),
    ),
  ),
  /** A background script's summary: its calls, what they wrote and cost. */
  summary: Schema.optional(ScriptDeliverySummarySchema),
  /** Body lines its driver rendered, carried as given: facts only the
   *  model reads (a command's output, a program's documents). */
  lines: Schema.optional(Schema.Array(Schema.String)),
  /** A native run's output: its reply, as a block (none when empty), and the
   *  files its calls touched. */
  output: Schema.optional(
    Schema.Struct({
      response: Schema.String,
      files: Schema.Array(Schema.String),
    }),
  ),
  /** Failure text; its presence is what makes the delivery an error report. */
  message: Schema.optional(Schema.String),
});
/** A child run's report to its parent ({@link ChildRunDeliverySchema}). */
export type ChildRunDelivery = typeof ChildRunDeliverySchema.Type;

/** A message: a user's or a run's text, or the run's own note. */
const FollowUpMessageSchema = Schema.Struct({
  text: Schema.String,
  /** What the transcript and the queued list show instead of `text`. */
  displayText: Schema.optional(Schema.String),
  /** Media a user follow-up attached (e.g. pasted images), by address:
   *  the row links the blobs, so they live as long as it does. */
  media: Schema.optional(Schema.Array(StoredMediaSchema)),
  /** The skills a user activated with the message, by name: `text` already
   *  carries their instructions, and the run records them when it takes
   *  the message. */
  skills: Schema.optional(ActivatedSkillsSchema),
  from: FollowUpSenderSchema,
});
/**
 * One follow-up as it is queued, taken, and shown: a message, or a child's
 * delivery to its parent, whose facts are rendered once, as the envelope its
 * parent's model reads, where the row becomes the run's message. A run's own
 * note (`from.kind: 'self'`) is framed as one there (`wakeNoteText`). A
 * loop's own maintenance wake and a
 * person's `/compact` or model switch are never follow-up rows: the run's
 * loop holds those in memory (`followUpReader`).
 */
const FollowUpContentSchema = Schema.Union([
  FollowUpMessageSchema,
  Schema.Struct({
    delivery: ChildRunDeliverySchema,
    from: FollowUpSenderSchema,
  }),
]);
/** One follow-up: a message, or a child run's delivery. */
export type FollowUpContent = typeof FollowUpContentSchema.Type;

/** What a follow-up is to the run that reads it: what a person typed, another
 *  run's message, the report of a run it started or asked, or its own note
 *  for a later time. */
export type FollowUpKind = 'user' | 'message' | 'report' | 'note';

const KIND_OF_SENDER = {
  user: 'user',
  run: 'message',
  self: 'note',
} as const satisfies Record<FollowUpSender['kind'], FollowUpKind>;

export const followUpKind = (followUp: {
  readonly from: FollowUpSender;
  readonly delivery?: unknown;
}): FollowUpKind =>
  'delivery' in followUp ? 'report' : KIND_OF_SENDER[followUp.from.kind];

/**
 * What a stop does to each kind of follow-up sent after it, until the run's
 * next activation. `continues`: it wakes the run. `waits`: it is accepted and
 * read once a message continues the run. `dropped`: it is rejected, and the
 * stop drops those queued unread. A message from another run `continues` the
 * run too, unless a person stopped it: then it is rejected, since only that
 * person continues their Stop.
 */
const AFTER_STOP = {
  user: 'continues',
  message: 'continues',
  report: 'waits',
  note: 'dropped',
} as const satisfies Record<FollowUpKind, 'continues' | 'waits' | 'dropped'>;

/** The rows that decide what a run's queued input may do. */
export interface InputGate {
  /** The latest stop since the run's activation. */
  readonly stop: {
    readonly commit: number;
    readonly reason: RunStopReason;
  } | null;
  readonly activation: { readonly commit: number } | null;
  readonly end: { readonly outcome: RunOutcome } | null;
}

/** Whether the run rejects a new follow-up of `kind` until its next
 *  activation. */
export const refusedAfterStop = (
  kind: FollowUpKind,
  { stop }: Pick<InputGate, 'stop'>,
): boolean =>
  stop !== null &&
  (droppedByStop(kind) || (kind === 'message' && stop.reason === 'user'));

/** Whether a stop of its run drops a pending follow-up of `kind` unread. */
export const droppedByStop = (kind: FollowUpKind): boolean =>
  AFTER_STOP[kind] === 'dropped';

/**
 * Whether a follow-up queued at `commit` wakes nothing and is read once a
 * later message continues the run: every one a stop found queued, one sent
 * after it that waits (`AFTER_STOP`), and one the run failed without reading,
 * though it was queued before that activation began. So a message starts a
 * failing run once, never again and again.
 */
export const isHeldBack = (
  kind: FollowUpKind,
  commit: number,
  { stop, activation, end }: InputGate,
): boolean =>
  (stop !== null &&
    (commit <= stop.commit || AFTER_STOP[kind] !== 'continues')) ||
  (end?.outcome === RUN_OUTCOME.FAILED &&
    activation !== null &&
    commit < activation.commit);

/** What a follow-up asks of its run, as its `followup.queued` row stores
 *  it. */
export const FollowUpRequestSchema = Schema.Struct({
  content: FollowUpContentSchema,
  /** When the row may be read; the rules are in `FollowUpReader.ts`. */
  holdUntil: Schema.optional(Schema.Literal('turn')),
});

/**
 * Why a follow-up left the queue, stated by the writer of its
 * `followup.consumed` row: it became part of a turn's user message
 * (`turn`); a child's prompt or delivery was answered by the report or tool
 * result committed beside it (`answered`); or it was dropped unread (`dropped`):
 * a message a person took back, or a wake note its run cancelled or a stop of
 * its run ended. Who a run worked for (the session database's `asking`)
 * reads the first two.
 */
export const FollowUpDispositionSchema = Schema.Literals([
  'turn',
  'answered',
  'dropped',
]);
/** A `followup.consumed` row's `disposition`. */
export type FollowUpDisposition = typeof FollowUpDispositionSchema.Type;

/**
 * Why a persisted run is not continued here: the one answer a resume, a
 * message to a run with no loop here, a run's records and its view give.
 * `missing` (the run or its configuration is absent), `finished` (nothing
 * left to continue from), `unusableCheckpoint` (its saved state is
 * there but cannot be continued: never `finished`, which would say it ended
 * normally), `pluginUnavailable` (no loaded plugin registers a fact kind
 * the run holds, and `cause` names its plugin, kind and stored version),
 * `capReached` (a spend cap it runs under is spent), or `notResumable` (e.g.
 * its input is closed).
 */
export const ResumeRejectionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('missing'),
    record: Schema.Literals(['run', 'configuration']),
  }),
  Schema.Struct({ kind: Schema.Literal('finished') }),
  Schema.Struct({ kind: Schema.Literal('unusableCheckpoint') }),
  Schema.Struct({
    kind: Schema.Literal('pluginUnavailable'),
    plugin: Schema.String,
    cause: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('capReached'),
    maxCostUsd: Schema.Finite,
    spentUsd: Schema.Finite,
  }),
  Schema.Struct({ kind: Schema.Literal('notResumable') }),
]);
/** One reason a resume is rejected ({@link ResumeRejectionSchema}). */
export type ResumeRejection = typeof ResumeRejectionSchema.Type;

/** The reason a message or resume was rejected, shared by hosts and tools. */
export function describeRejection(reason: ResumeRejection): string {
  switch (reason.kind) {
    case 'missing':
      return reason.record === 'run'
        ? 'This task is no longer in this project.'
        : 'This task has no saved configuration.';
    case 'finished':
      return 'This run cannot be continued. Start it again, or start a new agent task.';
    case 'unusableCheckpoint':
      return "This run's saved state could not be loaded, so it cannot be continued. Delete it from history and start a new agent task.";
    case 'pluginUnavailable':
      return `${reason.cause} Load a compatible plugin to resume this run.`;
    case 'capReached':
      return `This run cannot continue: the spend cap it runs under, ${formatSpendUsd(reason.maxCostUsd)}, is reached (${formatSpendUsd(reason.spentUsd)} spent). Fork it or start a new agent task.`;
    case 'notResumable':
      return 'This run cannot accept messages right now. Resume it, or start a new agent task.';
  }
}
