/**
 * General › Approval: when agents pause for approval before acting.
 * A grant made on a request card lasts for that task only.
 */

import { html, css, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

import { APPROVAL_POLICY_SETTING } from '@texra-ai/worldline/schemas';
import { renderSettingsSectionHeading } from '@ui/wa/settingsSection';
import { TexraSignalElement } from '@ui/litBase';

import { renderStateSettingChoiceRow } from '../components/shared/stateSettingRows';

@customElement('approval-tab')
export class ApprovalTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
      }
    `,
  ];

  override render(): TemplateResult {
    return html`
      <div class="tab-content-container">
        <div class="settings-section">
          ${renderSettingsSectionHeading({
            icon: 'shield',
            title: 'Approval & safety',
            description: 'Choose when agents pause for approval before acting.',
          })}
          ${renderStateSettingChoiceRow(APPROVAL_POLICY_SETTING)}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'approval-tab': ApprovalTab;
  }
}
