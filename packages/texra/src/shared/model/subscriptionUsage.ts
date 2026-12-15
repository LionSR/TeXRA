import { Schema } from 'effect';
import {
  DeclinableUsageRouteSchema,
  NonNegativeIntSchema,
  PlanQuotaFailureSchema,
} from '@texra-ai/worldline/schemas';

const SubscriptionUsageWindowSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  /** The model the window limits; absent for a window of the whole plan. */
  model: Schema.optional(Schema.NonEmptyString),
  percentUsed: Schema.Number.check(
    Schema.isBetween({ minimum: 0, maximum: 100 }),
  ),
  resetAt: Schema.optional(NonNegativeIntSchema),
  /** How long the window is, in minutes, when the provider or llm says. */
  windowMinutes: Schema.optional(Schema.Finite),
});
export type SubscriptionUsageWindow =
  (typeof SubscriptionUsageWindowSchema)['Type'];

const PlanUsageUnknownSchema = Schema.Literals([
  'unobserved',
  ...PlanQuotaFailureSchema.pick([
    'invalid_credentials',
    'request_failed',
    'malformed_response',
  ]).literals,
]);
/** Why no window of a plan's quota is known. `unobserved` is a plan whose
 *  replies state its quota and none has arrived in this process yet. A plan
 *  with no credential to ask with has no record at all: its key row says
 *  so. */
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
  /** The signed-in account the windows are of, where a subscription holds
   *  several: Settings shows each under its account. Absent for a plan's
   *  active account and for a coding plan, which its key bills. */
  account: Schema.optional(Schema.String),
});
/** A plan whose windows are known ({@link PlanUsage}). */
export type KnownPlanUsage = typeof KnownPlanUsageSchema.Type;

/**
 * What the process knows of one subscription plan's quota: its windows as
 * last learned and when, or why none is known. The one record every meter
 * reads: the status bar's, the settings page's and the terminal's.
 */
export const PlanUsageSchema = Schema.Union([
  KnownPlanUsageSchema,
  Schema.Struct({
    plan: DeclinableUsageRouteSchema,
    unknown: PlanUsageUnknownSchema,
  }),
]);
export type PlanUsage = typeof PlanUsageSchema.Type;
