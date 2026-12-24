/**
 * Which token counts a usage record shows, in what order and under what
 * name: the progress view's usage strip and the VS Code task pill's tooltip
 * read the same list, so neither picks its own facts.
 */
import type { TokenUsageStats } from '@texra-ai/worldline/schemas';

/** The counters in order. Only the `always` ones show at zero; the rest
 *  stay hidden until the run reports them. `note` qualifies the name where
 *  there is room (a tooltip). */
const TOKEN_USAGE_STATS = Object.freeze([
  Object.freeze({ key: 'inputTokens', label: 'Input tokens', always: true }),
  Object.freeze({
    key: 'cachedInputTokens',
    label: 'Cache read tokens',
    note: 'discounted',
  }),
  Object.freeze({
    key: 'cacheMissInputTokens',
    label: 'Cache miss tokens',
    note: 'not served by the cache',
  }),
  Object.freeze({
    key: 'cacheWriteTokens',
    label: 'Cache creation tokens',
    note: 'billed above input',
  }),
  Object.freeze({ key: 'outputTokens', label: 'Output tokens', always: true }),
  Object.freeze({ key: 'reasoningTokens', label: 'Reasoning tokens' }),
] as const satisfies readonly {
  key: keyof TokenUsageStats | 'cacheMissInputTokens';
  label: string;
  note?: string;
  always?: true;
}[]);

/** One counter a usage record shows, with its value. */
export type TokenUsageStat = (typeof TOKEN_USAGE_STATS)[number] & {
  readonly value: number;
};

/** The counters `usage` shows, in order, each with its value. */
export function visibleTokenStats(usage: TokenUsageStats): TokenUsageStat[] {
  const cached = usage.cachedInputTokens ?? 0;
  const counts = {
    ...usage,
    // With no cache reads the misses are the whole input, already shown.
    cacheMissInputTokens:
      cached > 0 ? Math.max(0, usage.inputTokens - cached) : 0,
  };
  return TOKEN_USAGE_STATS.flatMap((stat) => {
    const value = counts[stat.key] ?? 0;
    return 'always' in stat || value > 0 ? [{ ...stat, value }] : [];
  });
}

/** The label of a task's own share of its spend, where its agents spent
 *  too: the progress view's usage strip and the terminal's `/status`. */
export const OWN_USAGE_LABEL = 'Own model calls';

/** Whether a run's agents spent anything: its tree's total is more than its
 *  own calls. Tokens too, not cost alone: under a subscription both costs
 *  can be zero while the agents' tokens are in the total. */
export function agentsSpent(
  own: TokenUsageStats,
  total: TokenUsageStats,
): boolean {
  return (
    own.cost !== total.cost ||
    own.inputTokens !== total.inputTokens ||
    own.outputTokens !== total.outputTokens
  );
}
