/**
 * General › Approval: when agents pause for approval before acting, and
 * the goal spend cap. The task-start
 * policy a task begins under; a grant made on a request card lasts for that
 * task only and is not set here.
 */

import { html, css, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

import {
  GOAL_MAX_COST_SETTING,
  APPROVAL_POLICY_SETTING,
} from '@texra-ai/worldline/schemas';
import { renderSettingsSectionHeading } from '@ui/wa/settingsSection';
import { TexraSignalElement } from '@ui/litBase';

import {
  renderStateSettingChoiceRow,
  renderStateSettingNumberRow,
} from '../components/shared/stateSettingRows';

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
        <div class="category-section">
          ${renderSettingsSectionHeading({
            icon: 'shield',
            title: 'Approval & safety',
            description: 'Choose when agents pause for approval before acting.',
          })}
          <div class="settings-section">
            ${renderStateSettingChoiceRow(APPROVAL_POLICY_SETTING)}
            ${renderStateSettingNumberRow(GOAL_MAX_COST_SETTING, {
              step: 0.5,
            })}
          </div>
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
