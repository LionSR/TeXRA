import { Schema } from 'effect';
import {
  DeclinableUsageRouteSchema,
  NonNegativeIntSchema,
  PlanQuotaFailureSchema,
} from '@texra-ai/worldline/schemas';

export const SubscriptionUsageWindowSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  percentUsed: Schema.Number.check(
    Schema.isBetween({ minimum: 0, maximum: 100 }),
  ),
  resetAt: Schema.optional(NonNegativeIntSchema),
});
export type SubscriptionUsageWindow =
  (typeof SubscriptionUsageWindowSchema)['Type'];

/**
 * What the process knows of one subscription plan's quota: its windows as
 * last learned and when, or why none is known. `unobserved` is a plan whose
 * replies state its quota and none has arrived in this process yet. The one
 * record every meter reads: the status bar's, the settings page's and the
 * terminal's.
 */
const PlanUsageUnknownSchema = Schema.Literals([
  'unobserved',
  ...PlanQuotaFailureSchema.literals,
]);
/** Why no window of a plan's quota is known. */
export type PlanUsageUnknown = typeof PlanUsageUnknownSchema.Type;

const KnownPlanUsageSchema = Schema.Struct({
  plan: DeclinableUsageRouteSchema,
  /** The plan's tier as its provider names it, when it says: plans of one
   *  route differ in their windows and limits, so the name is the
   *  provider's and no window is assumed. */
  planName: Schema.optional(Schema.NonEmptyString),
  windows: Schema.Array(SubscriptionUsageWindowSchema),
  /** When the windows were learned, in epoch milliseconds. */
  at: NonNegativeIntSchema,
});
/** A plan whose windows are known ({@link PlanUsage}). */
export type KnownPlanUsage = typeof KnownPlanUsageSchema.Type;

export const PlanUsageSchema = Schema.Union([
  KnownPlanUsageSchema,
  Schema.Struct({
    plan: DeclinableUsageRouteSchema,
    unknown: PlanUsageUnknownSchema,
  }),
]);
export type PlanUsage = typeof PlanUsageSchema.Type;
