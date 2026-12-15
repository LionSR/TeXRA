// Third-party imports
import { Number as Num } from 'effect';
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { join } from 'lit/directives/join.js';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports - shared schemas, styles, and constants
import {
  formatCount,
  formatCostUsd,
  isEmptyUsage,
  type ContextStateData,
  type TokenUsageStats,
  formatCompactTokenCount,
} from '@texra-ai/worldline/schemas';
import { contextGaugeTone, contextUsageText } from '@ui/copy/contextGauge';
import type { IconName } from '@ui/wa/iconNames';
import { designTokens } from '@ui/styles';
import { usageCostLabel, usageRouteBadge } from '@ui/copy/modelAccess';
import {
  OWN_USAGE_LABEL,
  agentsSpent,
  visibleTokenStats,
  type TokenUsageStat,
} from '@ui/copy/tokenUsage';
import { focusRingStyles } from '@ui/styles/controlStyles';
import { toneStyles } from '@ui/styles/toneStyles';

// Local imports - shared icons and utils
import { factDot } from '@ui/wa/factDot';
import { quotaBarStyles, renderMeterBar } from '@ui/wa/quotaBar';
import { renderTooltipAnchor } from '@ui/wa/tooltipAnchor';
import { waIcon } from '@ui/wa/webAwesomeIcons';

/** Each counter's icon and tooltip anchor in the strip; its name, order
 *  and visibility are `visibleTokenStats`'. */
const TOKEN_STAT_ICONS = Object.freeze({
  inputTokens: { icon: 'arrow-up', id: 'usage-input-icon' },
  cachedInputTokens: { icon: 'cloud-arrow-down', id: 'usage-cache-read-icon' },
  cacheMissInputTokens: { icon: 'cloud-arrow-up', id: 'usage-cache-miss-icon' },
  cacheWriteTokens: { icon: 'database', id: 'usage-cache-write-icon' },
  outputTokens: { icon: 'arrow-down', id: 'usage-output-icon' },
  reasoningTokens: { icon: 'comments', id: 'usage-reasoning-icon' },
} satisfies Record<TokenUsageStat['key'], { icon: IconName; id: string }>);

function renderTokenStat(stat: TokenUsageStat): TemplateResult {
  const { icon, id } = TOKEN_STAT_ICONS[stat.key];
  const name = 'note' in stat ? `${stat.label} (${stat.note})` : stat.label;
  const tooltip = `${name}: ${formatCount(stat.value)}`;
  return renderTooltipAnchor({
    id,
    className: 'token-stat',
    // prettier-ignore
    content: html`${waIcon(icon)}<span class="token-value">${formatCompactTokenCount(stat.value)}</span>`,
    tooltip,
  });
}

@customElement('usage-panel')
export class UsagePanel extends LitElement {
  static override styles = [
    designTokens,
    focusRingStyles,
    toneStyles,
    quotaBarStyles,
    css`
      :host {
        display: block;
      }

      .usage-summary-footer {
        padding: var(--wa-space-xs) 0;
        column-gap: var(--wa-space-s);
        display: flex;
        flex-wrap: wrap;
        row-gap: var(--wa-space-3xs);
        justify-content: space-between;
        align-items: baseline;
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
      }

      /* No opacity here or on the icons below. --color-text-secondary is
         already color-mix(… 70%, transparent), so the extra 0.85 (and a
         further 0.7 on icons) compounded to 0.595 / 0.4165 effective alpha:
         text measured 4.32:1 (Dark+) and 3.34:1 (Light Modern) against AA's
         4.5:1, and the icons missed the 3:1 non-text minimum in all four
         default themes. The token carries the de-emphasis on its own. */
      .context-state {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
      }

      :is(.run-summary, .context-state) wa-icon {
        font-size: var(--font-size-icon-sm);
        display: block;
        flex: 0 0 var(--font-size-icon-sm);
        width: var(--font-size-icon-sm);
        height: var(--font-size-icon-sm);
      }

      /* Each compact counter needs a keyboard-reachable explanation. Keeping
         the icon and value together also prevents either half wrapping away
         from the other at narrow widths. */
      .token-stat {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        border-radius: var(--border-radius);
        white-space: nowrap;
      }

      .run-summary__route {
        font-weight: var(--font-weight-normal);
        white-space: nowrap;
      }

      /* Context gauge bar */
      .context-gauge {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        border-radius: var(--border-radius);
      }

      .context-gauge .quota-bar {
        width: 80px;
      }

      .run-summary {
        display: contents;
      }

      .run-summary::details-content {
        flex-basis: 100%;
        min-width: 0;
      }

      .run-summary summary {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        width: fit-content;
        margin-inline-start: auto;
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
        border-radius: var(--border-radius);
        cursor: pointer;
        font-variant-numeric: tabular-nums;
      }

      .run-summary summary::-webkit-details-marker {
        display: none;
      }

      .run-summary summary:hover {
        background: var(--surface-hover);
        color: var(--wa-color-text-normal);
      }

      .run-summary[open] summary wa-icon {
        transform: rotate(180deg);
      }

      /* Token counts and cost tick on every stream event inside a
         right-aligned strip, so proportional digits shifted the whole footer
         on each update. Same treatment ToolTimer and WorktreeChip already use. */
      :is(.run-summary__value, .context-state__value) {
        color: var(--wa-color-text-normal);
        font-variant-numeric: tabular-nums;
      }

      .run-summary__value {
        padding-block: var(--wa-space-2xs);
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--wa-space-xs);
        min-width: 0;
      }

      .token-value,
      .context-state__value {
        display: block;
        line-height: var(--line-height-normal);
      }
    `,
  ];

  /** The total this footer shows: the run and every agent under it
   *  (`RunView.treeUsage`). */
  @property({ attribute: false }) usage!: TokenUsageStats;
  /** The run's own model calls (`RunView.usage`): its share of `usage`,
   *  named on hover when its agents spent too. */
  @property({ attribute: false }) ownUsage!: TokenUsageStats;
  @property({ attribute: false }) contextState: ContextStateData | null = null;

  /** Whether the usage stats have any non-zero values worth displaying. */
  private get hasUsage(): boolean {
    return !isEmptyUsage(this.usage);
  }

  /** `ContextStateDataSchema` requires both gauge fields, so presence is all
   *  there is to test. `renderContext` owns visibility from here. */
  private get hasContext(): boolean {
    return this.contextState != null;
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.hasUsage && !this.hasContext) {
      return nothing;
    }

    const { cost, usageRoute, usagePlan } = this.usage;
    const route = usageRouteBadge(usageRoute, usagePlan);
    const details = visibleTokenStats(this.usage).map(renderTokenStat);
    if (route) {
      details.push(
        html`<span id="usage-route-badge" class="run-summary__route"
          >${route.compactLabel}</span
        >`,
      );
    }
    const ownShare = this.ownShareLabel();
    return html`
      <div class="usage-summary-footer">
        <span class="context-state"> ${this.renderContext()} </span>
        ${
          this.hasUsage
            ? html`
                <details class="run-summary">
                  <summary
                    id="usage-cost"
                    class="focus-ring-inset"
                    aria-label=${`Usage details, ${usageCostLabel(this.usage)}`}
                  >
                    ${formatCostUsd(cost)} ${waIcon('chevron-down')}
                  </summary>
                  <span
                    class="run-summary__value"
                    role="group"
                    aria-label=${this.buildUsageLabel()}
                  >
                    ${join(details, factDot)}
                  </span>
                </details>
                ${ownShare ? html`<wa-tooltip for="usage-cost" placement="top-end">${ownShare}</wa-tooltip>` : nothing}
              `
            : nothing
        }
      </div>
    `;
  }

  /** The run's own share, when its agents spent too; undefined otherwise. */
  private ownShareLabel(): string | undefined {
    const own = this.ownUsage;
    const total = this.usage;
    if (!agentsSpent(own, total)) return undefined;
    return `${OWN_USAGE_LABEL}: ${formatCompactTokenCount(own.inputTokens)} input, ${formatCompactTokenCount(own.outputTokens)} output tokens, ${usageCostLabel(own)}. The total includes its agents.`;
  }

  private renderContext(): TemplateResult | typeof nothing {
    if (!this.contextState) return nothing;
    const { utilizationPercent } = this.contextState;
    // The bar is a widget that cannot overflow its own track, so it takes the
    // clamped value; the text states what the run measured.
    const clamped = Num.clamp(utilizationPercent, { minimum: 0, maximum: 100 });
    const usageText = contextUsageText(this.contextState);

    return renderTooltipAnchor({
      id: 'usage-context-gauge',
      className: 'context-gauge',
      content: html`<span class="context-label">Context</span>
        ${renderMeterBar(clamped, contextGaugeTone(clamped), 'Context used')}
        <span class="context-state__value">${usageText}</span>`,
      tooltip: `Context used: ${usageText}`,
    });
  }

  private buildUsageLabel(): string {
    const parts = visibleTokenStats(this.usage).map(
      ({ value, label }) =>
        `${formatCompactTokenCount(value)} ${label.toLowerCase()}`,
    );
    parts.push(usageCostLabel(this.usage));
    const ownShare = this.ownShareLabel();
    return `Total usage: ${parts.join(', ')}${ownShare === undefined ? '' : `. ${ownShare}`}`;
  }
}
