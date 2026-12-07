/** Checkbox list of models grouped by provider, with deprecated toggles and helper-model picker. */

import { html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

// Local imports - shared styles
import {
  DETAIL_SEPARATOR,
  MODEL_AVAILABILITY_STATUS,
  HELPER_MODEL_SETTING,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import { settingSignal } from '@ui/settings/settingsState';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { postToHost } from '@ui/settings/messageDispatcher';
import type {
  ModelSelectionGroup,
  ModelSelectionItem,
  ModelSelectionPage,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { ProviderKeyStatus } from '@texra/shared/settingsView/profileViewMessages';
import { EXPENSIVE_MODEL_HINT } from '@texra/shared/model/modelPicker';
import { factDot } from '@ui/wa/factDot';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { renderKeyStatusIcon, statusMarkStyles } from '@ui/wa/statusIcons';
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { statusGlyph } from '@ui/copy/runStatus';
import {
  renderDisclosureToggle,
  renderSettingsSectionHeading,
} from '@ui/wa/settingsSection';

// Side-effect imports - register WA icon component
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/switch/switch.js';
import '@awesome.me/webawesome/dist/components/button/button.js';

// Local imports - profile view styles and events
import { readSelectValue } from '@ui/wa/selectTemplates';
import { TexraSignalElement } from '@ui/litBase';
import { postStateSetting } from '../shared/stateSettingRows';
import { modelSelectionListStyles } from './ModelSelectionList.styles';

/** What the row's availability kind means and says. */
function availabilityOf({ availability, usageRoute }: ModelSelectionItem) {
  return {
    ...MODEL_AVAILABILITY_STATUS[availability],
    missingKey: availability === 'missing-key',
    label: modelAvailabilityLabel({ availability, usageRoute }),
  };
}

@customElement('model-selection-list')
export class ModelSelectionList extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    statusMarkStyles,
    modelSelectionListStyles,
  ];

  /** Absent until the host sends the page. */
  @property({ attribute: false }) page?: ModelSelectionPage;
  /** Absent until the profile state arrives; a group then shows no key icon. */
  @property({ attribute: false })
  providerKeyStatuses?: readonly ProviderKeyStatus[];

  @state() private expandedProvider: string | null = null;
  @state() private expandedDeprecated: Set<string> = new Set();

  private toggleProvider(provider: string): void {
    this.expandedProvider =
      this.expandedProvider === provider ? null : provider;
  }

  private toggleDeprecated(provider: string): void {
    const next = new Set(this.expandedDeprecated);
    if (next.has(provider)) {
      next.delete(provider);
    } else {
      next.add(provider);
    }
    this.expandedDeprecated = next;
  }

  private handleHelperModelChange(e: Event): void {
    postStateSetting(HELPER_MODEL_SETTING.key, readSelectValue(e));
  }

  private readonly renderRow = (model: ModelSelectionItem): TemplateResult =>
    html`<li>${this.renderModelRow(model)}</li>`;

  private renderModelRow(model: ModelSelectionItem): TemplateResult {
    const { locked: isLastEnabledModel } = model;
    const { available, missingKey, label } = availabilityOf(model);
    const icon =
      missingKey && !isLastEnabledModel
        ? ACTION_ICON.apiKey
        : statusGlyph({ tone: 'warning' });
    const title = isLastEnabledModel
      ? 'At least one active model must stay enabled'
      : missingKey
        ? `${label}${DETAIL_SEPARATOR}add a key in API keys`
        : label;
    const availabilityIcon =
      available && !isLastEnabledModel
        ? nothing
        : waIcon(icon, {
            className:
              icon === 'key'
                ? 'model-row-icon'
                : 'model-row-icon model-row-icon--warning',
            label: title,
            title,
          });

    return html`
      <div class="model-row">
        <wa-switch
          ?checked=${model.enabled}
          ?disabled=${(!available && !model.enabled) || isLastEnabledModel}
          @change=${(e: Event) => {
            if (!(e.target instanceof WaSwitch)) return;
            const { checked } = e.target;
            postToHost({
              command: SETTINGS_VIEW_COMMANDS.SET_MODEL_ENABLED,
              modelName: model.name,
              enabled: checked,
            });
          }}
        >
          <bdi class="model-name" dir="auto">${model.label}</bdi>
          <bdi class="model-shortname" dir="auto">(${model.name})</bdi>
          ${
            model.routeLabel
              ? html`<span class="model-route"
                  >${factDot()} <bdi dir="auto">${model.routeLabel}</bdi></span
                >`
              : nothing
          }
          ${availabilityIcon}
          ${
            model.isExpensive
              ? waIcon(statusGlyph({ tone: 'warning' }), {
                  className: 'model-row-icon model-row-icon--warning',
                  label: EXPENSIVE_MODEL_HINT,
                  title: EXPENSIVE_MODEL_HINT,
                })
              : nothing
          }
        </wa-switch>
        <span class="model-metadata">
          ${
            model.contextWindow
              ? html`<span>${model.contextWindow}</span>`
              : nothing
          }
          ${model.cost ? html`<span>${model.cost}</span>` : nothing}
        </span>
      </div>
    `;
  }

  private renderProviderGroup(group: ModelSelectionGroup): TemplateResult {
    const isExpanded = this.expandedProvider === group.provider;
    const enabledCount = group.current.filter((m) => m.enabled).length;
    const totalCount = group.current.length;
    const keyStatus = this.providerKeyStatuses?.find(
      (entry) => entry.provider === group.provider,
    );
    // Key status is read-only here. Setting, fetching, and removing keys all
    // live in the API Configuration section above; mirroring those actions in
    // this list produced two competing key UIs.
    const providerKeyStatus = keyStatus
      ? html`
          <span class="provider-group-key-status">
            ${renderKeyStatusIcon(keyStatus.status)}
          </span>
        `
      : nothing;

    return html`
      <section class="provider-group settings-disclosure">
        <div class="provider-group-header settings-disclosure-summary">
          ${renderDisclosureToggle({
            expanded: isExpanded,
            onToggle: () => this.toggleProvider(group.provider),
            content: html`<span class="provider-group-name">${group.label}</span
              ><span class="provider-group-count"
                >${enabledCount} of ${totalCount} enabled</span
              >`,
          })}
          <div class="provider-group-actions settings-disclosure-actions">
            ${providerKeyStatus}
          </div>
        </div>
        ${
          isExpanded
            ? html`
                <div class="provider-group-content settings-disclosure-content">
                  <ul class="model-list">
                    ${group.current.map(this.renderRow)}
                  </ul>
                  ${
                    group.deprecated.length > 0
                      ? this.renderDeprecatedToggle(group)
                      : nothing
                  }
                </div>
              `
            : nothing
        }
      </section>
    `;
  }

  private renderDeprecatedToggle(group: ModelSelectionGroup): TemplateResult {
    const isOpen = this.expandedDeprecated.has(group.provider);

    return html`
      <div class="deprecated-toggle settings-disclosure-summary">
        ${renderDisclosureToggle({
          expanded: isOpen,
          onToggle: () => this.toggleDeprecated(group.provider),
          content: html`${formatResultCount(group.deprecated.length, 'deprecated model')}`,
        })}
      </div>
      ${
        isOpen
          ? html`<ul class="model-list deprecated-models">
              ${group.deprecated.map(this.renderRow)}
            </ul>`
          : nothing
      }
    `;
  }

  private renderHelperModelDropdown(
    helperChoices: ModelSelectionPage['helperChoices'],
  ): TemplateResult {
    const helperModel = settingSignal(HELPER_MODEL_SETTING).get();
    // The control reads its setting row's words, as every setting row does.
    const { title, description } = HELPER_MODEL_SETTING;

    return html`
      <div class="helper-model-row">
        <span class="helper-model-label" aria-hidden="true">${title}</span>
        <wa-select
          id="helper-model-select"
          class="helper-model-select form-control-fill"
          .value=${helperModel}
          @change=${this.handleHelperModelChange}
        >
          <span slot="label" class="visually-hidden">${title}</span>
          <span slot="hint" class="visually-hidden">${description}</span>
          ${helperChoices.map(
            (m) => html`
              <wa-option value=${m.name}>
                ${m.label === m.name ? m.name : `${m.label} (${m.name})`}
              </wa-option>
            `,
          )}
        </wa-select>
        <span class="helper-model-help" aria-hidden="true">${description}</span>
      </div>
    `;
  }

  override render(): TemplateResult {
    const { groups = [], helperChoices = [] } = this.page ?? {};
    return html`
      <div class="model-selection-section">
        ${renderSettingsSectionHeading({
          title: 'Model selection',
          description:
            'Choose which models agents can use and the model used for quick helper steps.',
          icon: 'server',
        })}
        ${this.renderHelperModelDropdown(helperChoices)}
        <div class="settings-disclosure-list">
          ${groups.map((group) => this.renderProviderGroup(group))}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'model-selection-list': ModelSelectionList;
  }
}
