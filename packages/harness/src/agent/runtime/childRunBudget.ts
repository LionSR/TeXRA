/**
 * One child-run concurrency budget per session: the cap on concurrently live
 * native child model conversations ({@link ChildRunBudget}).
 *
 * Root runs, process children, and awaited children (which run while their
 * parent is blocked awaiting them) never acquire; a run's awaited calls are
 * bounded by its own semaphore of the same size (`AgentRun.awaitedCalls`).
 */

import * as os from 'node:os';

import { Context, Number as Num, Semaphore } from 'effect';

import { Settings, type ConfigProvider } from '@shared/config/settings';
import {
  CHILD_RUN_CONCURRENCY_BUDGET_RANGE,
  CHILD_RUN_CONCURRENCY_BUDGET_SETTING,
} from '@shared/state/stateSettings';

/**
 * The configured budget with the `auto` sentinel resolved to this machine's
 * core count. Not in `shared/`, which the settings webview loads and so must
 * stay free of `node:os`.
 */
export function resolveChildRunConcurrencyBudget(
  config: ConfigProvider,
): number {
  const configured = Settings.get(config, CHILD_RUN_CONCURRENCY_BUDGET_SETTING);
  if (configured !== CHILD_RUN_CONCURRENCY_BUDGET_RANGE.auto) return configured;
  return Num.clamp(os.availableParallelism(), {
    minimum: 1,
    maximum: CHILD_RUN_CONCURRENCY_BUDGET_RANGE.max,
  });
}

/**
 * One permit per background child, held around its loop. The session layer
 * sizes it at open; with none provided, it is unlimited.
 */
export const ChildRunBudget = Context.Reference<Semaphore.Semaphore>(
  '@texra-ai/worldline/session/ChildRunBudget',
  { defaultValue: () => Semaphore.makeUnsafe(Number.MAX_SAFE_INTEGER) },
);
