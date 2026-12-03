import { Schema } from 'effect';

import { RunOutcomeSchema } from './run';

export const StageSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  /** Its script card's `title`, or `Script` when the call named none. */
  name: Schema.String,
  /** Its first-appearance position among its run's transcript rows
   *  (`TranscriptRowBase.seqNo`), which orders it among them. */
  seqNo: Schema.Int,
  startTime: Schema.Number,
  /** When and with what outcome it closed; null while it is open, when it
   *  reads as its run reads. */
  end: Schema.NullOr(
    Schema.Struct({ outcome: RunOutcomeSchema, at: Schema.Number }),
  ),
});

/** A script's stage as the view holds it: its card, and how it closed. */
export type Stage = typeof StageSchema.Type;
