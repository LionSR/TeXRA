/** Provider API key statuses with set/remove/get-URL actions and per-provider settings. */

import { html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
// Local imports - shared styles
import { providerEndpointSetting } from '@texra-ai/worldline/schemas';
import WaInput from '@awesome.me/webawesome/dist/components/input/input.js';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { openExternalUrl, postToHost } from '@ui/settings/messageDispatcher';
import { hostState } from '@ui/settings/settingsState';
import type {
  ProviderKeyStatus,
  ProviderSetting,
} from '@texra/shared/settingsView/profileViewMessages';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import { PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import {
  INSTRUCTION_ACTION,
  INSTRUCTION_ACTION_BUTTON_LABELS,
} from '@ui/copy/instructionActions';
import {
  PLAN_CREDITS_DOC_LABEL,
  planCreditsHint,
  type PlanCredits,
} from '@ui/copy/modelAccess';
import { TexraSignalElement } from '@ui/litBase';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import {
  renderDisclosureToggle,
  renderSettingsRow,
  renderSettingsSectionHeading,
  renderSettingsToggleRow,
} from '@ui/wa/settingsSection';
import { renderKeyStatusIcon, statusMarkStyles } from '@ui/wa/statusIcons';

// Side-effect imports - register WA icon component
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/input/input.js';

// Local imports - profile view styles and events
import { postStateSetting } from '../shared/stateSettingRows';
import { providerKeyListStyles } from './ProviderKeyList.styles';
import './SubscriptionUsageRow';

@customElement('provider-key-list')
export class ProviderKeyList extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    statusMarkStyles,
    providerKeyListStyles,
  ];

  @property() section: 'keys' | 'subscriptions' = 'keys';

  @state() private expandedProvider: string | null = null;

  private toggleExpanded(provider: string): void {
    this.expandedProvider =
      this.expandedProvider === provider ? null : provider;
  }

  private renderActions(entry: ProviderKeyStatus): TemplateResult {
    const { displayName, provider, keyUrl } = entry;
    const setKey = {
      id: `provider-key-set-${provider}`,
      icon: ACTION_ICON.apiKey,
      label: PROVIDER_KEY_COPY.set(displayName),
      tooltip: INSTRUCTION_ACTION_BUTTON_LABELS[INSTRUCTION_ACTION.SET_API_KEY],
      onClick: () =>
        postToHost({
          command: SETTINGS_VIEW_COMMANDS.SET_PROVIDER_KEY,
          provider,
        }),
    } as const;
    const removeButton =
      entry.status === 'secret'
        ? renderIconActionButton({
            id: `provider-key-remove-${provider}`,
            icon: ACTION_ICON.delete,
            label: `Remove ${displayName} API key`,
            tooltip: 'Remove key',
            onClick: () =>
              postToHost({
                command: SETTINGS_VIEW_COMMANDS.REMOVE_PROVIDER_KEY,
                provider,
              }),
          })
        : nothing;

    return html`
      <div class="provider-actions action-button-group">
        ${
          this.section === 'subscriptions'
            ? renderLabeledActionButton({
                ...setKey,
                text: entry.status === 'none' ? 'Add key' : 'Set key',
                kind: 'secondary',
              })
            : renderIconActionButton(setKey)
        }
        ${renderIconActionButton({
          id: `provider-key-get-${provider}`,
          icon: ACTION_ICON.openExternal,
          label: `Open ${displayName} API key page`,
          tooltip: 'Get API key from provider',
          onClick: () => openExternalUrl(keyUrl),
        })}
        ${removeButton}
      </div>
    `;
  }

  private renderDetails(entry: ProviderKeyStatus): TemplateResult {
    const endpointInput =
      entry.customEndpoint !== null
        ? renderSettingsRow({
            label: 'Custom endpoint',
            labelFor: `endpoint-${entry.provider}`,
            control: html`<wa-input
              id=${`endpoint-${entry.provider}`}
              class="form-control-fill"
              name=${`endpoint-${entry.provider}`}
              type="url"
              inputmode="url"
              autocomplete="url"
              spellcheck="false"
              dir="ltr"
              .value=${entry.customEndpoint}
              placeholder="Leave blank for default"
              @change=${(e: Event) => {
                if (!(e.target instanceof WaInput)) return;
                // A blank field resets the row, as `/config` does: the
                // default endpoint is the row's default, not a stored ''.
                const value = e.target.value?.trim() || null;
                const endpoint = providerEndpointSetting(entry.provider);
                if (endpoint) postStateSetting(endpoint.key, value);
              }}
            ></wa-input>`,
          })
        : nothing;

    return html`
      <div class="settings-disclosure-content">
        ${endpointInput}
        ${entry.providerSettings.map((setting) => this.renderProviderSetting(setting))}
      </div>
    `;
  }

  private renderProviderSetting(setting: ProviderSetting): TemplateResult {
    const { warning, link } = setting;
    // The link follows the warning; a control with a link and no warning
    // shows the link alone.
    const note =
      warning === undefined && link === undefined
        ? nothing
        : html`<span class="provider-setting-warning status-mark tone-warning"
            >${warning ?? nothing}${
              link
                ? html` ${renderProviderLink(link.label, link.url)}`
                : nothing
            }</span
          >`;

    return renderSettingsToggleRow({
      label: setting.label,
      description: html`${setting.description}${note}`,
      checked: setting.value,
      onChange: (e: Event) => {
        if (e.target instanceof WaSwitch)
          postStateSetting(setting.key, e.target.checked);
      },
    });
  }

  private renderRow(entry: ProviderKeyStatus): TemplateResult | typeof nothing {
    const plan = CODING_PLAN_BY_API_PROVIDER.get(entry.provider);
    if ((plan !== undefined) !== (this.section === 'subscriptions'))
      return nothing;
    const isExpanded =
      plan !== undefined || this.expandedProvider === entry.provider;
    const planCredits = planCreditsHint(entry.provider);

    return html`
      <section
        class=${plan ? 'coding-plan' : 'settings-disclosure'}
        role="listitem"
      >
        <div class="settings-disclosure-summary">
          ${
            plan
              ? html`<span class="provider-name">${plan.displayName}</span>`
              : renderDisclosureToggle({
                  expanded: isExpanded,
                  onToggle: () => this.toggleExpanded(entry.provider),
                  label: `${entry.displayName} settings`,
                  content: html`<span class="provider-name"
                    ><bdi dir="auto">${entry.displayName}</bdi></span
                  >`,
                })
          }
          <span class="settings-disclosure-status">
            ${renderKeyStatusIcon(entry.status)}
          </span>
          <div class="settings-disclosure-actions">
            ${this.renderActions(entry)}
          </div>
        </div>
        ${
          planCredits && (isExpanded || entry.status !== 'secret')
            ? renderPlanCreditsHint(planCredits)
            : nothing
        }
        ${isExpanded ? this.renderDetails(entry) : nothing}
        ${
          plan
            ? html`<subscription-usage-row
                .snapshot=${hostState.get().subscriptionUsage?.find((usage) => usage.plan === plan.usageRoute)}
              ></subscription-usage-row>`
            : nothing
        }
      </section>
    `;
  }

  override render(): TemplateResult {
    const plans = this.section === 'subscriptions';
    const title = plans ? 'Coding plans' : 'API keys';
    const statuses = hostState.get().profile;
    return html`
      <div class="provider-keys-section">
        ${renderSettingsSectionHeading({
          title,
          description: plans
            ? 'Use a Kimi Code key for Kimi. GLM uses the same key for the Coding Plan and pay-as-you-go requests.'
            : 'Add a key from the provider’s developer console. Manage Kimi Code and GLM keys under Subscriptions.',
          icon: ACTION_ICON.apiKey,
        })}
        ${
          statuses === undefined
            ? renderLoadingState('Loading key status…')
            : html`<div
                class="settings-disclosure-list"
                role="list"
                aria-label=${title}
              >
                ${statuses.map((entry) => this.renderRow(entry))}
              </div>`
        }
      </div>
    `;
  }
}

/** A text link out of the provider list, opened by the host. */
function renderProviderLink(text: string, url: string): TemplateResult {
  return renderLabeledActionButton({
    text,
    kind: 'link',
    className: 'provider-setting-link',
    onClick: () => openExternalUrl(url),
  });
}

/** Under a provider row while it has no key or is expanded, for the providers
 *  whose consumer plans include monthly API credits (Claude Max or Team,
 *  ChatGPT Pro or Business): the credits are spent through the key this row
 *  sets. */
function renderPlanCreditsHint(credits: PlanCredits): TemplateResult {
  return html`<p class="provider-row-hint">
    ${credits.hint}
    ${renderProviderLink(PLAN_CREDITS_DOC_LABEL, credits.docUrl)}
  </p>`;
}

declare global {
  interface HTMLElementTagNameMap {
    'provider-key-list': ProviderKeyList;
  }
}
