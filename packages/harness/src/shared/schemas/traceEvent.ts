/** Trace inputs used by the same transcript fold during live display and replay. */
// Shared contracts and utilities
import { Schema } from 'effect';

import { ContextStateDataSchema } from './contextManagement';
import { LogLevelSchema, MessageTypeSchema } from './log';
import {
  ToolCallStatusSchema,
  ToolCardEndSchema,
  ToolCardSchema,
} from './toolCard';
import { FinishedToolResultSchema } from './toolResult';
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
/** The limit that ended an answer early: the model's output budget
 *  (`length`), or the provider's content filter. */
export type ResponseCut = typeof ResponseCutSchema.Type;

/** Durable transcript vocabulary; session events extend each arm. */
export const TraceRowFieldsSchema = Schema.Union([
  trace('log', {
    level: LogLevelSchema,
    message: Schema.String,
    data: Schema.optional(Schema.Json),
    messageType: Schema.optional(MessageTypeSchema),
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
   * A call's card opens. A run with a run history stores this row only for
   * a call that ends before its body starts (one its guard or a hook denied,
   * a tool the run lacks); a call whose body starts shows its `tool.intent`
   * as this row (`callCard`). A run without one (an agent-CLI child) stores
   * every card's.
   */
  trace('tool.start', {
    stageId: CardStageIdSchema,
    logId: Schema.String,
    toolName: Schema.String,
    input: Schema.Json,
    /** A script's call: the guest's latest `section()` title when it issued
     *  the call (`script.call.section`). */
    section: Schema.optional(Schema.String),
    /** The intent attempt the card opens for, from the second on. */
    attempt: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)),
    ),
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
    log: Schema.optional(ToolCardEndSchema),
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
  trace('stream.start', {
    id: Schema.String,
    kind: MessageTypeSchema,
  }),
  trace('stream.end', {
    id: Schema.String,
    finalText: Schema.optional(Schema.String),
  }),
  /** Authoritative final assistant text for the round that just ended the
   *  turn, decided once at the flow boundary (after replacement-rule
   *  cleanup) and carried as data from there. Fires at every mid-run turn
   *  boundary, not only the terminal round. The round's MODEL_RESPONSE stream carries raw
   *  provider chunks, so subscribers reconcile that stream's entry to this
   *  text rather than assume the two match. */
  /** The answer shown as final. `cut` names the limit that ended it early:
   *  the model's output budget, or the provider's content filter. */
  trace('response.finalized', {
    text: Schema.String,
    cut: Schema.optional(ResponseCutSchema),
  }),
]);

export type TraceRowFields = typeof TraceRowFieldsSchema.Type;

const TRANSCRIPT_EVENT_TYPES = new Set<string>(
  TraceRowFieldsSchema.members.map((schema) => schema.fields.type.literal),
);

/** Trace rows consumed by the transcript projection, including listing arms. */
export function isTranscriptEvent<T extends { type: string }>(
  event: T,
): event is Extract<T, { type: TraceRowFields['type'] }> {
  return TRANSCRIPT_EVENT_TYPES.has(event.type);
}
