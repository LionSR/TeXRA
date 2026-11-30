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
import { APPROVAL_POLICY_OPTIONS } from '@ui/copy/approvalPolicy';
import {
  renderSettingsChoiceRow,
  renderSettingsSectionHeading,
} from '@ui/wa/settingsSection';
import { TexraSignalElement } from '@ui/litBase';

import {
  postStateSetting,
  renderStateSettingNumberRow,
} from '../components/shared/stateSettingRows';
import { settingSignal } from '../settingsState';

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
            ${renderSettingsChoiceRow({
              label: 'Approval policy',
              value: settingSignal(APPROVAL_POLICY_SETTING).get(),
              choices: APPROVAL_POLICY_OPTIONS,
              onChange: (policy) =>
                postStateSetting(APPROVAL_POLICY_SETTING.key, policy),
            })}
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
