/**
 * What the process knows of a subscription plan's quota: the one record
 * every reader of it takes (a run's `resources` tool, a host's usage
 * meters), across a process boundary too.
 */
import { Schema, Struct } from 'effect';
import {
  PlanRouteSchema,
  PlanUsageSchema as ReportedPlanUsageSchema,
} from '@texra-ai/llm';

import { NonNegativeIntSchema } from '@shared/schemas/nonNegativeInt';

/** A plan whose windows are known ({@link PlanUsageSchema}): what its
 *  provider reported (llm's `PlanUsage`), and `at`, when the windows were learned, in epoch milliseconds:
 *  an endpoint's answer when it came, a reply's when it arrived, which may
 *  be long ago when no request was made since. */
export const KnownPlanUsageSchema = ReportedPlanUsageSchema.mapFields(
  Struct.assign({ plan: PlanRouteSchema, at: NonNegativeIntSchema }),
);
/** {@link KnownPlanUsageSchema}'s value. */
export type KnownPlanUsage = typeof KnownPlanUsageSchema.Type;

/** What is known of an account's quota: its windows and when they were
 *  learned, whichever source said so. */
export type PlanReading = Pick<KnownPlanUsage, 'at' | 'windows'>;

/** A reading's windows as they stand at `now`: one whose reset has passed
 *  since has started again, unused as far as is known, and its next reset is
 *  not stated yet. */
export const usageWindowsAt = (
  { windows }: Pick<PlanReading, 'windows'>,
  now: number,
): PlanReading['windows'] =>
  windows.map((window) =>
    window.resetAt === undefined || window.resetAt > now
      ? window
      : { ...Struct.omit(window, ['resetAt']), percentUsed: 0 },
  );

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
