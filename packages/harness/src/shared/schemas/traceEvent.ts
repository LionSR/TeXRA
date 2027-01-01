/** Trace inputs the transcript projection reads, live and on replay. */
// Shared contracts and utilities
import { Schema } from 'effect';

import { ContextStateDataSchema } from './contextManagement';
import {
  LogMessageTypeSchema,
  LogRowLevelSchema,
  MESSAGE_TYPES,
  type StreamKind,
} from './log';
import {
  ToolCallStatusSchema,
  ToolCardEndSchema,
  ToolCardSchema,
} from './toolCard';
import { EditRecordSchema, FinishedToolResultSchema } from './toolResult';
import { TokenUsageStatsSchema } from './usage';

function trace<T extends string, const F extends Schema.Struct.Fields>(
  type: T,
  fields: F,
) {
  return Schema.Struct({
    type: Schema.Literal(type),
    ...fields,
  });
}

/** The `script` card whose stage a call's card belongs to: carried by the
 *  card rows of a script's calls, and by no other row. */
export const CardStageIdSchema = Schema.optional(Schema.String);

const ProcessOutputStreamSchema = Schema.Literals(['stdout', 'stderr']);
/** The stream a process run's output chunk came from. */
export type ProcessOutputStream = typeof ProcessOutputStreamSchema.Type;

const ResponseCutSchema = Schema.Literals(['length', 'content-filter']);
/** The limit that ended a response early: the model's output budget
 *  (`length`), or the provider's content filter. */
export type ResponseCut = typeof ResponseCutSchema.Type;

/** Durable transcript vocabulary; session events extend each case. */
export const TraceRowFieldsSchema = Schema.Union([
  trace('log', {
    level: LogRowLevelSchema,
    message: Schema.String,
    data: Schema.optional(Schema.Json),
    messageType: Schema.optional(LogMessageTypeSchema),
  }),
  /** A chunk of a process run's output (a background command's), on the
   *  stream it came from: the run's transcript, and what `/output` reads.
   *  `elided` marks the gap a capped log leaves: how many characters of
   *  the stream were left out before this chunk, whose rows from here on
   *  are the stream's last window. */
  trace('process.output', {
    stream: ProcessOutputStreamSchema,
    text: Schema.String,
    elided: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  }),
  /**
   * A call's card opens. A run with a run history stores none: a display
   * read shows the row that issues a call (its `response`, a script run's
   * `handed-down` call, a script's `script.call`) as this row, with the
   * input the call was given and the card its tool states for it
   * (`callCard`). A run without one (an agent-CLI child) stores every
   * card's.
   */
  trace('tool.start', {
    stageId: CardStageIdSchema,
    logId: Schema.String,
    toolName: Schema.String,
    input: Schema.Json,
    /** A script's call: the guest's latest `section()` title when it issued
     *  the call (`script.call.section`). */
    section: Schema.optional(Schema.String),
    /** The card the tool states for this call (`ToolUseLog.card`). */
    card: Schema.optional(ToolCardSchema),
  }),
  /**
   * A call's card closes, or a card without a run history updates. A run
   * with a run history stores none: a display read shows the call's
   * `tool.result` as this row, its stored result as `result` (`callCard`).
   * A run without one (an agent-CLI child) stores it, with what its tool
   * last stated as `log`.
   */
  trace('tool.end', {
    stageId: CardStageIdSchema,
    logId: Schema.String,
    status: ToolCallStatusSchema,
    result: Schema.optional(FinishedToolResultSchema),
    /** The dispatcher finished the call without running its body
     *  (`tool.result.skipped`); `result` then holds why. */
    skipped: Schema.optional(Schema.Literal(true)),
    log: Schema.optional(ToolCardEndSchema),
    /** The files the call changed, whichever way it ran: what every reader
     *  of a run's changes reads. Absent when it changed none, failed, or
     *  took an earlier call's result. */
    edits: Schema.optional(Schema.Array(EditRecordSchema)),
  }),
  /**
   * One priced model turn of the row's run: never a running total, so a
   * run's usage is the sum of its rows. A run with a run history stores none: the
   * database projects one from each priced `model.message` response and
   * `context.edit` summary (`Database`'s display reads). A child's spend
   * is on the child's own run, never on its parent's. An
   * agent-CLI child, which has no run history, stores one per turn.
   */
  trace('usage', { usage: TokenUsageStatsSchema }),
  trace('context.state', {
    inputTokens: ContextStateDataSchema.fields.inputTokens,
    contextWindow: ContextStateDataSchema.fields.contextWindow,
  }),
]);

export type TraceRowFields = typeof TraceRowFieldsSchema.Type;

/**
 * A model's response as a transcript shows it, which no row stores: a
 * display read shows each `model.message` response that has reasoning or
 * text as this row (`responseRow`). Each part fills the transcript row its
 * stream wrote live ({@link responseStreamId}), or opens it when nothing
 * streamed; `cut` names the limit that ended the response early.
 */
export const ResponseRowFieldsSchema = trace('response', {
  responseId: Schema.String,
  reasoning: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  cut: Schema.optional(ResponseCutSchema),
});

/** The transcript row a response's `kind` stream writes: its stream's id
 *  live, and the row its response row fills once committed. */
export const responseStreamId = (responseId: string, kind: StreamKind) =>
  `${responseId}/${kind}`;

/** A response row's parts, each with the stream kind that carried it. */
export const responseParts = ({
  reasoning,
  text,
}: typeof ResponseRowFieldsSchema.Type) =>
  [
    [MESSAGE_TYPES.THINKING, reasoning],
    [MESSAGE_TYPES.MODEL_RESPONSE, text],
  ] as const;

/** What the transcript projection reads: the trace rows, listing cases
 *  included, and the response a display read shows. */
export type TranscriptEvent =
  | TraceRowFields
  | typeof ResponseRowFieldsSchema.Type;

const TRANSCRIPT_EVENT_TYPES = new Set<string>([
  ...TraceRowFieldsSchema.members.map((schema) => schema.fields.type.literal),
  ResponseRowFieldsSchema.fields.type.literal,
]);

/** Rows the transcript projection reads ({@link TranscriptEvent}). */
export function isTranscriptEvent<T extends { type: string }>(
  event: T,
): event is Extract<T, { type: TranscriptEvent['type'] }> {
  return TRANSCRIPT_EVENT_TYPES.has(event.type);
}
