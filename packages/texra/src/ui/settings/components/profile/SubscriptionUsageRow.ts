import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@awesome.me/webawesome/dist/components/details/details.js';

import { joinFacts } from '@texra-ai/worldline/schemas';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import {
  PLAN_USAGE,
  currentUsageWindows,
  formatSubscriptionUsageReset,
  formatSubscriptionUsageUpdated,
  planUsageName,
  subscriptionQuotaTone,
  subscriptionQuotaUsed,
  subscriptionUsageUnavailable,
  subscriptionUsageWindowLabel,
} from '@ui/copy/subscriptionUsage';
import { TexraElement } from '@ui/litBase';
import { TickerController } from '@ui/litControllers/TickerController';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import { quotaBarStyles, renderMeterBar } from '@ui/wa/quotaBar';

@customElement('subscription-usage-row')
export class SubscriptionUsageRow extends TexraElement {
  static override styles = [
    TexraElement.styles,
    toneStyles,
    quotaBarStyles,
    css`
      :host {
        display: contents;
      }

      .subscription-usage-row,
      .subscription-usage-row .settings-row-text {
        flex: 1 1 100%;
        width: 100%;
        min-width: 0;
      }

      wa-details {
        display: block;
        width: 100%;
        min-width: 0;
      }

      .usage-card {
        display: grid;
        gap: var(--wa-space-xs);
        padding: var(--wa-space-xs);
        background-color: var(--color-bg-secondary);
        border-radius: var(--border-radius);
      }

      .usage-window {
        display: grid;
        grid-template-columns: 5rem minmax(0, 1fr) 5.5rem 8rem;
        align-items: center;
        gap: var(--wa-space-xs);
        font-size: var(--font-size-sm);
      }

      .usage-percent,
      .usage-reset {
        white-space: nowrap;
      }

      wa-progress-bar {
        width: 100%;
      }

      .usage-window,
      .usage-updated {
        font-variant-numeric: tabular-nums;
      }

      .usage-plan {
        font-weight: var(--font-weight-medium);
      }

      .usage-reset {
        text-align: end;
      }

      .usage-updated,
      .usage-unavailable-detail {
        ${captionDeclarations}
      }

      @container settings (max-width: 520px) {
        .usage-window {
          grid-template-columns: minmax(0, 1fr) auto auto;
        }

        .usage-window wa-progress-bar {
          grid-column: 1 / -1;
          grid-row: 2;
        }
      }
    `,
  ];

  @property({ attribute: false }) snapshot?: PlanUsage;

  private readonly ticker = new TickerController(this, 60_000);

  /** A new snapshot re-reads the clock, so a just-read window's age is not
   *  measured from an older tick. */
  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('snapshot')) this.ticker.refresh();
  }

  override render(): TemplateResult | typeof nothing {
    const snapshot = this.snapshot;
    if (!snapshot) return nothing;
    // A plan with no credential has no usage to show; its key row says so.
    if ('unknown' in snapshot) {
      if (snapshot.unknown === 'missing_credentials') return nothing;
      return html`
        <div class="settings-row subscription-usage-row">
          <div class="settings-row-text">
            <wa-details
              class="panel-collapsible"
              summary=${joinFacts([PLAN_USAGE.title, PLAN_USAGE.unavailable])}
            >
              <span class="usage-unavailable-detail">
                ${subscriptionUsageUnavailable(snapshot.unknown)}
              </span>
            </wa-details>
          </div>
        </div>
      `;
    }

    const now = this.ticker.now;
    const planName = planUsageName(snapshot);
    // An account's windows sit under its row, which names it.
    return html`
      <div class="settings-row subscription-usage-row">
        <div class="settings-row-text">
          <div class="usage-card">
            ${
              snapshot.account === undefined
                ? html`<span class="usage-plan"
                    ><bdi dir="auto">${PLAN_USAGE.of(planName)}</bdi></span
                  >`
                : nothing
            }
            ${currentUsageWindows(snapshot, now).map((window) => {
              const label = subscriptionUsageWindowLabel(window);
              const percent = subscriptionQuotaUsed(window);
              const reset = formatSubscriptionUsageReset(window.resetAt, now);
              return html`
                <div class="usage-window">
                  <span class="usage-label"
                    ><bdi dir="auto">${label}</bdi></span
                  >
                  ${renderMeterBar(window.percentUsed, subscriptionQuotaTone(window), PLAN_USAGE.windowOf(planName, label))}
                  <span class="usage-percent"
                    ><bdi dir="auto">${percent}</bdi></span
                  >
                  <span class="usage-reset"
                    ><bdi dir="auto">${reset ?? ''}</bdi></span
                  >
                </div>
              `;
            })}
            <span class="usage-updated">
              ${formatSubscriptionUsageUpdated(snapshot.at, now)}
            </span>
          </div>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'subscription-usage-row': SubscriptionUsageRow;
  }
}
