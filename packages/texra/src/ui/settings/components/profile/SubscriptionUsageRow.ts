import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@awesome.me/webawesome/dist/components/details/details.js';

import { joinFacts } from '@texra-ai/worldline/schemas';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import type { PlanUsage } from '@texra-ai/worldline/schemas';
import {
  PLAN_USAGE,
  formatSubscriptionUsageUpdated,
  planUsageName,
  subscriptionUsageUnavailable,
} from '@ui/copy/subscriptionUsage';
import { TexraElement } from '@ui/litBase';
import { TickerController } from '@ui/litControllers/TickerController';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import {
  quotaBarStyles,
  renderUsageWindows,
  usageWindowStyles,
} from '@ui/wa/quotaBar';

@customElement('subscription-usage-row')
export class SubscriptionUsageRow extends TexraElement {
  static override styles = [
    TexraElement.styles,
    toneStyles,
    quotaBarStyles,
    usageWindowStyles,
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
      }

      .usage-plan {
        font-weight: var(--font-weight-medium);
      }

      .usage-updated,
      .usage-unavailable-detail {
        ${captionDeclarations}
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
    if ('unknown' in snapshot) {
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

    const { now } = this.ticker;
    // An account's windows sit under its row, which names it; a coding
    // plan has no account row.
    return html`
      <div class="settings-row subscription-usage-row">
        <div class="settings-row-text">
          <div class="usage-card">
            ${
              codingPlanForUsageRoute(snapshot.plan)
                ? html`<span class="usage-plan"
                    ><bdi dir="auto"
                      >${PLAN_USAGE.of(planUsageName(snapshot))}</bdi
                    ></span
                  >`
                : nothing
            }
            ${renderUsageWindows(snapshot, now)}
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
