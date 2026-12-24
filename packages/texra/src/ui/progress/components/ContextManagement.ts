/** Displays compaction / clearing / max_tokens reduction events as collapsible details. */

// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports - shared styles
import type { IconName } from '@ui/wa/iconNames';
import { TexraElement } from '@ui/litBase';
import { renderTooltipAnchor } from '@ui/wa/tooltipAnchor';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - progress view helpers
import {
  buildDetailsCard,
  buildDetailsSummary,
} from '../formatters/htmlBuilders';

// Local imports - styles
import { bannerDetailsWaDetailsStyles } from '../styles/logEntryStyles';
import { contextManagementStyles } from './ContextManagement.styles';

/** Stat item to display. Local to this renderer (icon-resolved); the
 *  transcript's own `StatItem` is the key-based row shape it derives from. */
interface StatItem {
  icon: IconName;
  label: string;
  value: string;
}

@customElement('context-management')
export class ContextManagement extends TexraElement {
  static override styles = [
    TexraElement.styles,
    bannerDetailsWaDetailsStyles,
    contextManagementStyles,
  ];

  /** The event's title. */
  @property() label = '';

  /** Statistics items to display */
  @property({ attribute: false }) items: StatItem[] = [];

  override render(): TemplateResult | typeof nothing {
    if (this.items.length === 0) {
      return nothing;
    }

    return html`
      ${buildDetailsCard({
        summary: buildDetailsSummary({
          iconName: 'caret-down',
          label: this.label,
          labelClass: 'context-title',
        }),
        body: () =>
          html`<div class="context-content">
            ${repeat(
              this.items,
              (item) => item.label,
              (item, index) =>
                renderTooltipAnchor({
                  id: `context-stat-${index}`,
                  className: 'stat-item',
                  content: html`${waIcon(item.icon)}
                    <span class="visually-hidden">${item.label}: </span>
                    <bdi class="stat-value">${item.value}</bdi>`,
                  tooltip: item.label,
                }),
            )}
          </div>`,
      })}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'context-management': ContextManagement;
  }
}
