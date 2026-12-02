import { Result, Schema } from 'effect';

import {
  CompactionActivityDataSchema,
  ContextManagementDataSchema,
} from './contextManagement';
import { ErrorLogDataSchema } from './errors';
import { MESSAGE_TYPES, type LogMessageType } from './log';
import { UserMessagePayloadSchema, WebSearchPayloadSchema } from './toolCard';

const StreamingTextDataSchema = Schema.StructWithRest(
  Schema.Struct({
    status: Schema.optional(Schema.Literals(['running', 'completed'])),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

/**
 * The payload contract of a durable `log` row, one per `messageType`. The
 * transcript projection decodes a row's `data` here exactly once; a payload its
 * schema rejects becomes a visible error row, never a cast.
 */
const LOG_PAYLOAD_SCHEMAS = {
  [MESSAGE_TYPES.THINKING]: Schema.optional(StreamingTextDataSchema),
  [MESSAGE_TYPES.WEB_SEARCH]: WebSearchPayloadSchema,
  [MESSAGE_TYPES.MODEL_RESPONSE]: Schema.optional(StreamingTextDataSchema),
  [MESSAGE_TYPES.USER_MESSAGE]: Schema.optional(UserMessagePayloadSchema),
  // A status note is its message alone: no payload can reach the transcript.
  [MESSAGE_TYPES.PROGRESS_STATUS]: Schema.Undefined,
  [MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY]: CompactionActivityDataSchema,
  [MESSAGE_TYPES.ERROR]: Schema.optional(ErrorLogDataSchema),
  [MESSAGE_TYPES.CONTEXT_MANAGEMENT]: ContextManagementDataSchema,
  [MESSAGE_TYPES.DEFAULT]: Schema.optional(Schema.Unknown),
} satisfies Record<LogMessageType, Schema.Top>;

/**
 * What a trace's log methods take: a row's category (subscribers pick a
 * render style from it) with the payload the transcript decodes for it,
 * so a pairing is checked where it is written; or no category, a default
 * row with any data. The row stores the payload as JSON; a `Cause` stores
 * as the error it raised.
 */
export type LogOptions =
  | { readonly messageType?: undefined; readonly data?: unknown }
  | {
      // A payload is required unless the type's schema accepts none.
      [
        K in LogMessageType
      ]: undefined extends (typeof LOG_PAYLOAD_SCHEMAS)[K]['Encoded']
        ? {
            readonly messageType: K;
            readonly data?: (typeof LOG_PAYLOAD_SCHEMAS)[K]['Encoded'];
          }
        : {
            readonly messageType: K;
            readonly data: (typeof LOG_PAYLOAD_SCHEMAS)[K]['Encoded'];
          };
    }[LogMessageType];

/** The decoded `log` row payload for message type `K`. */
type LogPayloadOf<K extends LogMessageType> = {
  readonly messageType: K;
  readonly data: (typeof LOG_PAYLOAD_SCHEMAS)[K]['Type'];
};

/** A decoded `log` row payload, discriminated by its message type. */
export type LogPayload = {
  [K in LogMessageType]: LogPayloadOf<K>;
}[LogMessageType];

/** Decode one `log` row payload, or name the schema's objection. */
export function decodeLogPayload<K extends LogMessageType>(
  messageType: K,
  data: unknown,
):
  | { readonly payload: { [P in K]: LogPayloadOf<P> }[K] }
  | { readonly issue: string } {
  // An error row is read strictly; see ErrorLogDataSchema.
  const parsed = Schema.decodeUnknownResult(LOG_PAYLOAD_SCHEMAS[messageType])(
    data,
    messageType === MESSAGE_TYPES.ERROR
      ? { onExcessProperty: 'error' }
      : undefined,
  );
  if (Result.isFailure(parsed)) return { issue: parsed.failure.message };
  const payload: LogPayloadOf<K> = { messageType, data: parsed.success };
  return { payload };
}
