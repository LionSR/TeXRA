// How full something is, as a bar: a subscription window's quota or a run's
// context window, painted in its tone once it nears its limit; and a plan's
// quota as one row per window, for every surface that lists them. The surface
// adopts `toneStyles` and sizes a bar of its own.

import { css, html, nothing, type CSSResult, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import '@awesome.me/webawesome/dist/components/progress-bar/progress-bar.js';

import type { KnownPlanUsage } from '@texra-ai/worldline/schemas';
import type { RunTone } from '@ui/copy/runStatus';
import {
  currentUsageWindows,
  formatSubscriptionUsageReset,
  PLAN_USAGE,
  planUsageName,
  subscriptionQuotaTone,
  subscriptionQuotaUsed,
  subscriptionUsageWindowLabel,
} from '@ui/copy/subscriptionUsage';

export const quotaBarStyles: CSSResult = css`
  .quota-bar {
    --track-height: 0.3rem;
    --indicator-color: var(--color-text-secondary);
  }

  .quota-bar:is(.tone-warning, .tone-danger) {
    --indicator-color: var(--tone-color);
  }
`;

/** The bar for something `percentUsed` full, in the `tone` its owner reads
 *  from that percentage; only a warning or danger tone colours it. `label`
 *  names it for a screen reader; without one the bar is decoration beside
 *  text that says the same. */
export function renderMeterBar(
  percentUsed: number,
  tone: RunTone | undefined,
  label?: string,
): TemplateResult {
  return html`<wa-progress-bar
    class="quota-bar ${tone === undefined ? '' : `tone-${tone}`}"
    value=${percentUsed}
    label=${ifDefined(label)}
    aria-hidden=${label === undefined ? 'true' : nothing}
  ></wa-progress-bar>`;
}

/** {@link renderUsageWindows}' layout: a window's words over its bar, or on
 *  one line with it where a settings page is wide enough. */
export const usageWindowStyles: CSSResult = css`
  .usage-window {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--wa-space-3xs) var(--wa-space-xs);
    font-variant-numeric: tabular-nums;
  }

  .usage-window .quota-bar {
    grid-column: 1 / -1;
    grid-row: 2;
    width: 100%;
  }

  .usage-used {
    color: var(--tone-color, inherit);
  }

  .usage-used,
  .usage-reset {
    white-space: nowrap;
  }

  .usage-reset {
    color: var(--color-text-secondary);
    text-align: end;
  }

  @container settings (min-width: 521px) {
    .usage-window {
      grid-template-columns: 5rem minmax(0, 1fr) 5.5rem 8rem;
    }

    .usage-window .quota-bar {
      grid-column: auto;
      grid-row: auto;
    }
  }
`;

/** Each window of a plan's quota still running at `now`: what it is, how
 *  much of it is used, and when it resets. */
export function renderUsageWindows(
  usage: KnownPlanUsage,
  now: number,
): TemplateResult[] {
  return currentUsageWindows(usage, now).map((window) => {
    const label = subscriptionUsageWindowLabel(window);
    const tone = subscriptionQuotaTone(window);
    return html`<div
      class="usage-window ${tone === undefined ? '' : `tone-${tone}`}"
    >
      <bdi>${label}</bdi>
      ${renderMeterBar(window.percentUsed, tone, PLAN_USAGE.windowOf(planUsageName(usage), label))}
      <span class="usage-used">${subscriptionQuotaUsed(window)}</span>
      <span class="usage-reset"
        >${formatSubscriptionUsageReset(window.resetAt, now)}</span
      >
    </div>`;
  });
}
