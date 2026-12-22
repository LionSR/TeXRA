/**
 * What the process knows of a subscription plan's quota: the one record
 * every reader of it takes (a run's `resources` tool, a host's usage
 * meters), across a process boundary too.
 */
import { Schema } from 'effect';
import { PlanRouteSchema } from '@texra-ai/llm';

import { NonNegativeIntSchema } from '@shared/schemas/nonNegativeInt';

const PlanUsageWindowSchema = Schema.Struct({
  /** The provider's own name for the window (`five_hour`, `weekly`). */
  name: Schema.NonEmptyString,
  /** The model the window limits; absent for a window of the whole plan. */
  model: Schema.optional(Schema.NonEmptyString),
  percentUsed: Schema.Number.check(
    Schema.isBetween({ minimum: 0, maximum: 100 }),
  ),
  /** When the window resets, in epoch milliseconds. */
  resetAt: Schema.optional(NonNegativeIntSchema),
  /** How long the window is, in minutes, when the provider or llm says. */
  windowMinutes: Schema.optional(Schema.Finite),
});

/** A plan whose windows are known ({@link PlanUsageSchema}). */
export const KnownPlanUsageSchema = Schema.Struct({
  plan: PlanRouteSchema,
  /** The plan's tier as its provider names it, when it says: plans of one
   *  route differ in their windows and limits, so the name is the
   *  provider's and no window is assumed. */
  planName: Schema.optional(Schema.NonEmptyString),
  windows: Schema.Array(PlanUsageWindowSchema),
  /** When the windows were learned, in epoch milliseconds: an endpoint's
   *  answer when it came, a reply's when it arrived, which may be long ago
   *  when no request was made since. */
  at: NonNegativeIntSchema,
});
/** {@link KnownPlanUsageSchema}'s value. */
export type KnownPlanUsage = typeof KnownPlanUsageSchema.Type;

/** One plan's quota as the process knows it: its windows as last learned
 *  and when, or why none is known. */
export const PlanUsageSchema = Schema.Union([
  KnownPlanUsageSchema,
  Schema.Struct({
    plan: PlanRouteSchema,
    unknown: Schema.Literals([
      // The plan's replies state its quota, and none has in this process.
      'unobserved',
      // The plan's endpoint refused the key, failed, or named no window.
      'invalid_credentials',
      'request_failed',
      'malformed_response',
    ]),
  }),
]);
/** {@link PlanUsageSchema}'s value. */
export type PlanUsage = typeof PlanUsageSchema.Type;
