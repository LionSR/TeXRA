import { Schema, Struct } from 'effect';

import { UsageRecordSchema } from '@texra-ai/worldline/host';

/**
 * One entry of the `log-usage-v2` edge function's batch: the harness's record
 * of a call, its run id as `streamId`, and what this host stamps. Each entry
 * is checked against it before queueing, and the edge function must accept
 * everything this schema accepts.
 */
export const UsageLogEntrySchema = UsageRecordSchema.mapFields(
  Struct.omit(['runId']),
).mapFields(
  Struct.assign({
    timestamp: Schema.String.check(
      Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, {
        expected: 'a UTC ISO 8601 date-time',
      }),
    ),
    streamId: Schema.optional(Schema.NonEmptyString),
    extensionVersion: Schema.optional(Schema.NonEmptyString),
    editorType: Schema.optional(Schema.NonEmptyString),
  }),
);

export type UsageLogEntry = typeof UsageLogEntrySchema.Type;
