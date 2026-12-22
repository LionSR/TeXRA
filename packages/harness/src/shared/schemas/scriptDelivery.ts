import { Schema } from 'effect';

import {
  NonNegativeFiniteSchema,
  NonNegativeIntSchema,
} from './nonNegativeInt';

/** How a background script's calls ended, by outcome: every call counts
 *  under one. */
const ScriptTallySchema = Schema.Struct({
  completed: NonNegativeIntSchema,
  failed: NonNegativeIntSchema,
  cancelled: NonNegativeIntSchema,
  /** Skipped by the user. */
  skipped: NonNegativeIntSchema,
});
export type ScriptTally = typeof ScriptTallySchema.Type;

/** Compact, host-neutral facts used to present a background script's
 *  delivery. */
export const ScriptDeliverySummarySchema = Schema.Struct({
  name: Schema.String,
  outcome: Schema.Literals(['completed', 'failed', 'stopped']),
  sectionCount: NonNegativeIntSchema,
  tally: ScriptTallySchema,
  costUsd: NonNegativeFiniteSchema,
  durationMs: NonNegativeIntSchema,
  /** The files the script's calls wrote, each once, by workspace path. */
  files: Schema.Array(Schema.String),
  errorCause: Schema.NullOr(Schema.String),
});

/** What a finished script reports: its calls' tally, cost, duration,
 *  files written and failure. */
export type ScriptDeliverySummary = typeof ScriptDeliverySummarySchema.Type;
