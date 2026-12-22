/**
 * How a subscription's usage reads in every host: its windows, percentages,
 * reset and freshness, as the settings view and the CLI status print them.
 */
import type {
  KnownPlanUsage,
  PlanUsage,
  PlanUsageUnknown,
  SubscriptionUsageWindow,
} from '@texra/shared/model/subscriptionUsage';
import {
  formatCompactDuration,
  FACT_SEPARATOR,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { formatRelativeTime, ageOf } from '@ui/copy/format';
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';
import type { RunTone } from '@ui/copy/runStatus';

const STALE_AFTER_MS = 2 * 60_000;

/** The words of a plan's usage meters, in the status bar and in Settings. */
export const PLAN_USAGE = Object.freeze({
  title: 'Plan usage',
  refresh: 'Check usage again',
  unavailable: 'unavailable',
  /** A plan's card, where no account row above it names the plan. */
  of: (plan: string): string => `${plan} usage`,
  /** What one window's bar measures, for assistive technology. */
  windowOf: (plan: string, window: string): string => `${plan} ${window} usage`,
});

/** The plan as its provider names its tier, else as TeXRA names the plan. */
export const planUsageName = (usage: PlanUsage): string =>
  ('planName' in usage ? usage.planName : undefined) ??
  modelAvailabilityLabel({
    availability: 'subscription-access',
    usageRoute: usage.plan,
  });

/** A plan's windows still running at `now`: a figure learned before its
 *  window reset says nothing about the window that followed. */
export const currentUsageWindows = (
  usage: KnownPlanUsage,
  now: number,
): readonly SubscriptionUsageWindow[] =>
  usage.windows.filter(
    (window) => window.resetAt === undefined || window.resetAt > now,
  );

/** The window a one-figure meter stands for: the one the plan runs out of
 *  first, the most used, whichever windows the plan has. */
export const limitingUsageWindow = (
  windows: readonly SubscriptionUsageWindow[],
): SubscriptionUsageWindow | undefined =>
  windows.toSorted((a, b) => b.percentUsed - a.percentUsed).at(0);

/** A window's span as a label: whole days, whole hours, else minutes. */
function spanLabel(minutes: number): string {
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

/** A window as a compact, stable label: the model it limits, if one, then
 *  its span where llm knows it (the reply's, or that of a name llm mints),
 *  else the provider's own name for it. No span is read from a name here. */
export function subscriptionUsageWindowLabel(
  window: SubscriptionUsageWindow,
): string {
  const prefix = window.model === undefined ? '' : `${window.model}: `;
  if (window.windowMinutes !== undefined && window.windowMinutes > 0)
    return `${prefix}${spanLabel(window.windowMinutes)}`;
  return `${prefix}${window.name.toLowerCase().replaceAll('_', ' ')}`;
}

/** The tone a usage window paints with, by how much is used: an error once it
 *  is used up, a caution at four fifths or more, and nothing to say below
 *  that. The CLI status bar and the settings view's meters read it. */
export function subscriptionQuotaTone(
  window: Pick<SubscriptionUsageWindow, 'percentUsed'>,
): Extract<RunTone, 'warning' | 'danger'> | undefined {
  if (window.percentUsed >= 100) return 'danger';
  if (window.percentUsed >= 80) return 'warning';
  return undefined;
}

/** The percent of a window used, as every host prints it: to one decimal.
 *  A window that has started reads at least 0.1, and one not yet used up
 *  at most 99.9, so rounding never says 0 or 100 when it is not. */
export function subscriptionQuotaPercent(
  window: Pick<SubscriptionUsageWindow, 'percentUsed'>,
): number {
  const { percentUsed } = window;
  const rounded = Math.round(percentUsed * 10) / 10;
  if (percentUsed > 0 && rounded === 0) return 0.1;
  if (percentUsed < 100 && rounded === 100) return 99.9;
  return rounded;
}

/** A window's usage as every host words it, the percent used: "30% used". */
export function subscriptionQuotaUsed(
  window: Pick<SubscriptionUsageWindow, 'percentUsed'>,
): string {
  return `${subscriptionQuotaPercent(window)}% used`;
}

/**
 * A coarse wait for a reset (`1d 20h`, `20h 22m`, `5m`): two units at most,
 * whole minutes, and no minutes once it reaches a day (two units alone would
 * back-fill a zero hour with them, `1d 58m`); under a minute is
 * `less than a minute`.
 */
export function formatResetDuration(durationMs: number): string {
  const wholeMinutes = Math.floor(Math.max(0, durationMs) / 60_000);
  if (wholeMinutes === 0) return 'less than a minute';
  const flooredMinutes =
    wholeMinutes >= 1440 ? wholeMinutes - (wholeMinutes % 60) : wholeMinutes;
  return formatCompactDuration(flooredMinutes * 60_000);
}

/** When a window still running at `now` (`currentUsageWindows`) resets. */
export function formatSubscriptionUsageReset(
  resetAt: number | undefined,
  now: number,
): string | undefined {
  if (resetAt === undefined) return undefined;
  return `resets in ${formatResetDuration(resetAt - now)}`;
}

export function formatSubscriptionUsageUpdated(
  fetchedAt: number,
  now: number,
): string {
  return now - fetchedAt >= STALE_AFTER_MS
    ? joinFacts([
        'stale',
        `updated ${formatRelativeTime(ageOf(fetchedAt, now))}`,
      ])
    : 'updated just now';
}

/** Why a plan shows no windows, as the settings page and the status bar
 *  both say it. */
export function subscriptionUsageUnavailable(reason: PlanUsageUnknown): string {
  switch (reason) {
    case 'unobserved':
      return 'No usage reported for this account. TeXRA also checks Codex when signed in to the same account.';
    case 'invalid_credentials':
      return 'The provider rejected the configured credentials.';
    case 'malformed_response':
      return 'The provider returned usage data TeXRA could not read.';
    case 'request_failed':
      return 'The provider usage request failed. Try refreshing again shortly.';
  }
}

/** Compact provider usage text for the detailed CLI status. */
export function formatSubscriptionUsageSummary(
  usage: PlanUsage,
  now: number,
): string | undefined {
  if ('unknown' in usage) return 'usage unavailable';
  return (
    currentUsageWindows(usage, now)
      .map((window) => {
        const reset = formatSubscriptionUsageReset(window.resetAt, now);
        return joinFacts([
          `${subscriptionUsageWindowLabel(window)}: ${subscriptionQuotaUsed(window)}`,
          reset,
        ]);
      })
      .join(FACT_SEPARATOR) || undefined
  );
}
