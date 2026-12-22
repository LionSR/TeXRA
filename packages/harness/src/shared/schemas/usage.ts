import { Schema, Struct } from 'effect';
import { BillingRouteSchema } from '@texra-ai/llm';

import {
  NonNegativeFiniteSchema,
  NonNegativeIntSchema,
} from './nonNegativeInt';

/** Who paid for a usage record: a model call's billing route, or the Claude
 *  subscription a delegated Claude Code run is signed in with. */
const UsageRouteSchema = Schema.Union([
  BillingRouteSchema,
  Schema.Literal('claude-subscription'),
]);
/** {@link UsageRouteSchema}'s value. */
export type UsageRoute = typeof UsageRouteSchema.Type;

/**
 * Priced token counts under the names of the package's `TurnUsage`, from
 * one call or summed over many. A count the provider did not report is
 * absent.
 */
export const TokenUsageStatsSchema = Schema.Struct({
  inputTokens: NonNegativeIntSchema,
  outputTokens: NonNegativeIntSchema,
  cost: NonNegativeFiniteSchema,
  /** The part of `inputTokens` read from the provider's cache. The rest is
   *  what the cache did not serve, cache writes included. */
  cachedInputTokens: Schema.optional(NonNegativeIntSchema),
  /** Prompt tokens written to the provider's cache (Anthropic). */
  cacheWriteTokens: Schema.optional(NonNegativeIntSchema),
  reasoningTokens: Schema.optional(NonNegativeIntSchema),
  usageRoute: Schema.optional(UsageRouteSchema),
  /** The subscription plan that covered this usage, when the route names one
   *  (today only `chatgpt-subscription`). Recorded per usage row so a resumed
   *  run still reports the plan it actually ran on, not today's. */
  usagePlan: Schema.optional(Schema.String),
});

/** A model call's token counts and cost, or a run's sum of them. */
export type TokenUsageStats = typeof TokenUsageStatsSchema.Type;

/** The sum with no charges has all counters and no route or plan. */
export const EMPTY_USAGE = Object.freeze({
  inputTokens: 0,
  outputTokens: 0,
  cost: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  reasoningTokens: 0,
} satisfies Required<Omit<TokenUsageStats, 'usageRoute' | 'usagePlan'>>);
const USAGE_COUNTER_KEYS = Struct.keys(EMPTY_USAGE);

/** Whether usage stats are all zeros (effectively empty). */
export function isEmptyUsage(usage: TokenUsageStats): boolean {
  return (
    usage === EMPTY_USAGE ||
    USAGE_COUNTER_KEYS.every((key) => (usage[key] ?? 0) === 0)
  );
}

/** Accumulates usage stats from an iterable into a single total. The route
 *  and plan are kept when every nonempty item names the same one. */
export function sumUsageStats(
  items: Iterable<TokenUsageStats>,
): TokenUsageStats {
  const total = { ...EMPTY_USAGE };
  let first = true;
  let route: UsageRoute | undefined;
  let plan: string | undefined;
  for (const usage of items) {
    if (isEmptyUsage(usage)) continue;
    for (const key of USAGE_COUNTER_KEYS) total[key] += usage[key] ?? 0;
    route = first || route === usage.usageRoute ? usage.usageRoute : undefined;
    plan = first || plan === usage.usagePlan ? usage.usagePlan : undefined;
    first = false;
  }
  return {
    ...total,
    ...(route && { usageRoute: route }),
    ...(plan && { usagePlan: plan }),
  };
}
