/** Live elapsed-time timer for in-progress tool calls. */

// Third-party imports
import {
  LitElement,
  html,
  css,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports
import { TickerController } from '@ui/litControllers/TickerController';
import { formatCompactDuration } from '@texra-ai/worldline/schemas';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

@customElement('tool-timer')
export class ToolTimer extends LitElement {
  static override styles = css`
    :host {
      display: inline;
    }
    /* Metadata is secondary text, not faded text: an opacity over the
       secondary token falls under the normal-text contrast floor. */
    .timer {
      ${detailTextDeclarations}
      margin-inline-start: var(--wa-space-xs);
      font-variant-numeric: tabular-nums;
    }
  `;

  /** Start timestamp in milliseconds (Date.now() epoch). */
  @property({ attribute: false }) startTime = 0;

  /** Timeout limit in milliseconds. When set, displayed as "elapsed / limit". */
  @property({ attribute: false }) timeoutMs = 0;

  private readonly _ticker = new TickerController(this, 1000);

  protected override willUpdate(changedProperties: PropertyValues<this>): void {
    if (changedProperties.has('startTime')) this._ticker.refresh();
  }

  override render(): TemplateResult | typeof nothing {
    if (this.startTime <= 0) return nothing;
    const elapsed = formatCompactDuration(this._ticker.now - this.startTime);
    const limit =
      this.timeoutMs > 0 ? formatCompactDuration(this.timeoutMs) : null;
    // prettier-ignore
    return html`<span class="timer" role="timer" aria-live="off" aria-label=${`Elapsed time: ${elapsed}${limit === null ? '' : ` of ${limit}`}`} dir="ltr">${elapsed}${limit === null ? nothing : ` / ${limit}`}</span>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'tool-timer': ToolTimer;
  }
}
