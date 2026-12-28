/**
 * What a plan says of its quota, as data: its named usage windows and the
 * tier it names. Browser-safe, so a reader across a process boundary
 * decodes the same shape the quota sources (`planUsage.ts`) produce.
 */
import { Schema } from 'effect';

import { CountSchema } from '../protocol.js';

/** One quota window of a plan, as a share of its limit. */
const PlanUsageWindowSchema = Schema.Struct({
  /** The provider's own name for the window (`five_hour`, `weekly`). */
  name: Schema.NonEmptyString,
  /** The model the window limits, when the plan meters one model on its
   *  own; absent for a window of the whole plan. */
  model: Schema.optional(Schema.NonEmptyString),
  percentUsed: Schema.Number.check(
    Schema.isBetween({ minimum: 0, maximum: 100 }),
  ),
  /** When the window resets, in epoch milliseconds. */
  resetAt: Schema.optional(CountSchema),
  /** How long the window is, in minutes, when the provider says. */
  windowMinutes: Schema.optional(Schema.Finite),
});
/** {@link PlanUsageWindowSchema}'s value. */
export type PlanUsageWindow = typeof PlanUsageWindowSchema.Type;

/** A window's `percentUsed` from a used fraction: the fraction clamped into
 *  [0, 1] and rounded to a tenth of a percent, so the result stays in the
 *  window's [0, 100] range. */
export const percentUsedFromFraction = (fraction: number): number =>
  Math.round(Math.min(1, Math.max(0, fraction)) * 1000) / 10;

/** A plan's reported usage. No window means the body named none it reads. */
export const PlanUsageSchema = Schema.Struct({
  /** The plan's tier as the provider names it, when it says: plans of one
   *  route differ in their windows and limits, so the name is the
   *  provider's and no window is assumed. */
  planName: Schema.optional(Schema.NonEmptyString),
  windows: Schema.Array(PlanUsageWindowSchema),
});
/** {@link PlanUsageSchema}'s value. */
export type PlanUsage = typeof PlanUsageSchema.Type;
