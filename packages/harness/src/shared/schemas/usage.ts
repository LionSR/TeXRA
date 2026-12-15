import { Schema, Struct, type Types } from 'effect';
import { type BillingRoute, BillingRouteSchema } from '@texra-ai/llm';

import {
  NonNegativeFiniteSchema,
  NonNegativeIntSchema,
} from './nonNegativeInt';

/**
 * Priced token counts under the names of the package's `TurnUsage`, from
 * one call or summed over many. A count the provider did not report is
 * absent.
 */
export const TokenUsageStatsSchema = Schema.Struct({
  inputTokens: NonNegativeIntSchema,
  outputTokens: NonNegativeIntSchema,
  cost: NonNegativeFiniteSchema,
  /** Prompt tokens read from the provider's cache. */
  cachedInputTokens: Schema.optional(NonNegativeIntSchema),
  /** Prompt tokens the cache did not serve: input minus cache reads, so
   *  cache writes included. */
  cacheMissInputTokens: Schema.optional(NonNegativeIntSchema),
  /** Prompt tokens written to the provider's cache (Anthropic). */
  cacheWriteTokens: Schema.optional(NonNegativeIntSchema),
  reasoningTokens: Schema.optional(NonNegativeIntSchema),
  /** Prompt tokens a provider-run tool added (Google). */
  toolUsePromptTokens: Schema.optional(NonNegativeIntSchema),
  usageRoute: Schema.optional(BillingRouteSchema),
  /** The subscription plan that covered this usage, when the route names one
   *  (today only `chatgpt-subscription`). Recorded per usage row so a resumed
   *  run still reports the plan it actually ran on, not today's. */
  usagePlan: Schema.optional(Schema.String),
});

/** A model call's token counts and cost, or a run's sum of them. */
export type TokenUsageStats = typeof TokenUsageStatsSchema.Type;

/**
 * The cache counts of one call whose provider reports its cache reads:
 * the reads, and the input they did not cover. Every protocol counts cache
 * reads and writes inside the input, so a write is a miss. `null` reads are
 * a provider that reported none, and the record carries neither count.
 */
export function cacheReadSplit(
  inputTokens: number,
  cachedInputTokens: number | null,
): Pick<TokenUsageStats, 'cachedInputTokens' | 'cacheMissInputTokens'> {
  if (cachedInputTokens === null) return {};
  return {
    cachedInputTokens,
    cacheMissInputTokens: Math.max(0, inputTokens - cachedInputTokens),
  };
}

/** A usage total under construction: every counter present and writable. */
type EmptyUsageStats = Types.Mutable<
  Required<Omit<TokenUsageStats, 'usageRoute' | 'usagePlan'>> &
    Pick<TokenUsageStats, 'usageRoute' | 'usagePlan'>
>;

/** Returns zero-initialized usage stats. */
export function emptyUsageStats(): EmptyUsageStats {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cost: 0,
    cachedInputTokens: 0,
    cacheMissInputTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    toolUsePromptTokens: 0,
  };
}

/** The numeric counters of a usage row; the route and plan are not counted. */
type UsageCounterKey = Exclude<
  keyof TokenUsageStats,
  'usageRoute' | 'usagePlan'
>;
const USAGE_COUNTER_KEYS = Struct.keys(TokenUsageStatsSchema.fields).filter(
  (key): key is UsageCounterKey => key !== 'usageRoute' && key !== 'usagePlan',
);

/** Whether usage stats are all zeros (effectively empty). */
export function isEmptyUsage(usage: TokenUsageStats): boolean {
  return USAGE_COUNTER_KEYS.every((key) => (usage[key] ?? 0) === 0);
}

/** Accumulates usage stats from an iterable into a single total. The route
 *  and plan are kept when every nonempty item names the same one. */
export function sumUsageStats(
  items: Iterable<TokenUsageStats>,
): TokenUsageStats {
  const total = emptyUsageStats();
  const routes = new Set<BillingRoute | undefined>();
  const plans = new Set<string | undefined>();
  for (const usage of items) {
    let used = false;
    for (const key of USAGE_COUNTER_KEYS) {
      const value = usage[key] ?? 0;
      if (value === 0) continue;
      total[key] += value;
      used = true;
    }
    if (!used) continue;
    routes.add(usage.usageRoute);
    plans.add(usage.usagePlan);
  }
  const [route] = routes;
  const [plan] = plans;
  if (routes.size === 1 && route) total.usageRoute = route;
  if (plans.size === 1 && plan) total.usagePlan = plan;
  return total;
}
