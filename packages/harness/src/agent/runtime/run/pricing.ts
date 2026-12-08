/**
 * The run's priced usage for one completed turn. The package prices the
 * turn's usage evidence; the price is a runtime fact stamped on the
 * `response` row beside the dispatch facts, so a resumed run's cost is
 * the sum of its rows and nothing else. Each call is also reported to the
 * process usage log, at its list price.
 */
import { Effect } from 'effect';
import { listCost, turnCost, type TurnResult } from '@texra-ai/llm';

import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import {
  programGrants,
  programOf,
  type AgentConfig,
  type TokenUsageStats,
  type RunId,
} from '@shared/schemas';
import type { UsageLog } from '@shared/usageLog';
import type { SettingsStores } from '@shared/config/settings';
import { environment } from '@utils/system/nodeWorkspace';

/** The prompt tokens the cache did not serve: the reported input less its
 *  cache reads. Every protocol counts cache reads and writes inside the
 *  input, so a write is a miss. */
const cacheMissInputTokens = (usage: NonNullable<TurnResult['usage']>) =>
  Math.max(0, (usage.inputTokens ?? 0) - (usage.cachedInputTokens ?? 0));

/**
 * The priced usage of one turn, or `null` when the provider reported none.
 * A plan route bills nothing: the subscription already paid for the call.
 */
export function priceTurnUsage(
  bound: BoundModel,
  usage: TurnResult['usage'],
): TokenUsageStats | null {
  if (usage === null) return null;
  const usageRoute = bound.billing;
  const inputTokens = usage.inputTokens ?? 0;
  const {
    cachedInputTokens: cached,
    cacheWriteTokens,
    reasoningTokens,
    toolUsePromptTokens,
  } = usage;
  return {
    inputTokens,
    outputTokens: usage.outputTokens ?? 0,
    cost: turnCost(bound.config, usage, {
      plan: usageRoute !== 'api-key',
      tier: bound.serviceTier ?? undefined,
    }),
    usageRoute,
    ...(bound.plan !== undefined ? { usagePlan: bound.plan } : {}),
    ...(cached !== null ? { cachedInputTokens: cached } : {}),
    ...(cached !== null
      ? { cacheMissInputTokens: cacheMissInputTokens(usage) }
      : {}),
    ...(cacheWriteTokens !== null ? { cacheWriteTokens } : {}),
    ...(reasoningTokens !== null ? { reasoningTokens } : {}),
    ...(toolUsePromptTokens !== null ? { toolUsePromptTokens } : {}),
  };
}

/**
 * The program name a usage entry may carry (`agentName`). Telemetry is
 * metadata only, and a run's label, an installed plugin's program name or
 * an agent's own program name can be any private string, so only the name
 * of a program the app wrote goes out; a chat run, or any other program's,
 * carries none.
 */
export function usageAgentName(
  config: Pick<AgentConfig, 'script'>,
): string | undefined {
  return programGrants(config).appAuthored
    ? programOf(config)?.name
    : undefined;
}

/**
 * Who a call's usage is billed to: the program it serves
 * (`usageAgentName`; absent for a chat run) and its run, null for a call
 * that serves no run (a draft polish).
 */
export interface UsageAttribution {
  readonly agentName: string | undefined;
  readonly runId: RunId | null;
}

/**
 * Report one call's usage to the process usage log, under the catalog entry
 * and at its list price whatever the route billed, so a plan's call reads
 * what it would have cost on an API key. It writes no session row: a turn's
 * usage is its `response` row and a compaction's its `context.edit` row.
 * The log cannot fail: its sender owns delivery (queued, batched, retried)
 * and says so when it gives up.
 */
export const reportUsage = Effect.fn('pricing.reportUsage')(function* (
  usageLog: UsageLog['Service'],
  bound: BoundModel,
  usage: TurnResult['usage'],
  responseTimeMs: number,
  attribution: UsageAttribution,
  { config }: SettingsStores,
): Effect.fn.Return<void> {
  if (usage === null) return;
  const env = yield* environment;
  const cachedInputTokens = usage.cachedInputTokens ?? 0;
  yield* usageLog.log(
    {
      model: bound.catalogEntry.id,
      provider: bound.origin.protocol,
      ...(attribution.agentName !== undefined && {
        agentName: attribution.agentName,
      }),
      inputTokens: cacheMissInputTokens(usage),
      outputTokens: usage.outputTokens ?? 0,
      listCost: Number(
        listCost(
          bound.catalogEntry,
          usage,
          bound.serviceTier ?? undefined,
        ).toFixed(6),
      ),
      responseTimeMs: Math.round(responseTimeMs),
      cachedInputTokens,
      reasoningTokens: usage.reasoningTokens ?? 0,
      usageRoute: bound.billing,
      ...(attribution.runId === null ? {} : { runId: attribution.runId }),
    },
    config,
    env,
  );
});
