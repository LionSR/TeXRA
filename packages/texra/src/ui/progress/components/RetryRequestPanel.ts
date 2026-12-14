/** Retry request card: "The request to <model> failed", Retry / Stop task. */

// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/details/details.js';

// Local imports - shared schemas
import { REQUEST_ACTIONS } from '@texra/shared/session/surfaceDecision';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { modelFailureText } from '@ui/copy/modelAccess';
import {
  REQUEST_ASK,
  retryFailureDetails,
  RETRY_OWN_KEY_LABEL,
} from '@ui/copy/requestCards';
import type { IconName } from '@ui/wa/iconNames';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';

// Local imports - base class
import { BaseRequestPanel } from './BaseRequestPanel';

// Local imports - styles
import { retryRequestPanelStyles } from './RetryRequestPanel.styles';

@customElement('retry-request-panel')
export class RetryRequestPanel extends BaseRequestPanel<'retry'> {
  static override styles = [BaseRequestPanel.styles, retryRequestPanelStyles];

  protected override get primaryIcon(): IconName {
    return ACTION_ICON.retry;
  }

  protected override renderAsk(): string {
    return REQUEST_ASK.retry(this.permission.data.model);
  }

  protected override handleExtraKey(key: string): boolean {
    if (key !== 'k' || !this.canUseOwnApiKey()) return false;
    this.emitAction(REQUEST_ACTIONS.retry.k);
    return true;
  }

  override render(): TemplateResult {
    const data = this.permission.data;
    const detailsText = retryFailureDetails(data.failure);

    return this.renderCard(
      html`
        <div class="retry-request__error">
          ${modelFailureText(data.failure)}
        </div>
        ${
          detailsText
            ? html`
                <wa-details class="collapsible-quiet">
                  <span slot="summary">Error details</span>
                  <div class="retry-request__error-body">${detailsText}</div>
                </wa-details>
              `
            : nothing
        }
      `,
      this.canUseOwnApiKey()
        ? renderLabeledActionButton({
            icon: ACTION_ICON.apiKey,
            text: RETRY_OWN_KEY_LABEL,
            shortcut: 'k',
            action: 'useOwnApiKey',
            onClick: () => this.emitAction(REQUEST_ACTIONS.retry.k),
          })
        : nothing,
    );
  }

  // ===========================================================================
  // Utilities
  // ===========================================================================

  /** The run decided the offer; the card only renders it. */
  private canUseOwnApiKey(): boolean {
    return this.permission.data.credentialSwitch !== null;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'retry-request-panel': RetryRequestPanel;
  }
}
