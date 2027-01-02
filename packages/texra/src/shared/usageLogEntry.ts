import { Schema } from 'effect';

import type { UsageRecord } from '@texra-ai/worldline/host';

/** What this host adds to the harness's record of a call. */
export const UsageStampSchema = Schema.Struct({
  timestamp: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, {
      expected: 'a UTC ISO 8601 date-time',
    }),
  ),
  /** The record's run id. */
  streamId: Schema.optional(Schema.NonEmptyString),
  extensionVersion: Schema.optional(Schema.NonEmptyString),
  editorType: Schema.optional(Schema.NonEmptyString),
});

/** One entry of the `log-usage-v2` edge function's batch. */
export type UsageLogEntry = Omit<UsageRecord, 'runId'> &
  typeof UsageStampSchema.Type;
