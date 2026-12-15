/**
 * Subscription sign-in and routing preference for one provider.
 *
 * ChatGPT and Grok render the identical card: its heading with Add account,
 * one row per account kept on this machine (`subscription-account-row`) with
 * the one in use marked, and, once there is an account, the switch that
 * bills an API key instead. The markup is written once. Its words are the
 * account copy every host shows (`SUBSCRIPTION_AUTH_COPY`); the descriptor
 * ({@link SubscriptionSectionProvider}) holds only what differs otherwise.
 */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared auth

// Local imports - shared styles
import {
  CHATGPT_CODEX_CONTEXT_WINDOW_SETTING,
  SUBSCRIPTION_ROUTES,
  type SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import type { SubscriptionAuthStatus } from '@texra/shared/model/subscriptionAuthStatus';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { openExternalUrl, postToHost } from '@ui/settings/messageDispatcher';
import { ACCOUNT_LIST, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import {
  renderSettingsSectionHeading,
  renderSettingsToggleRow,
} from '@ui/wa/settingsSection';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - settings view components
import {
  postStateSetting,
  renderStateSettingNumberRow,
} from '../shared/stateSettingRows';

// Side-effect imports - register WA and settings components
import '@awesome.me/webawesome/dist/components/button/button.js';
import './SubscriptionAccountRow';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

/** Everything one provider contributes to the shared section. */
interface SubscriptionSectionProvider {
  /** Caveat shown under the heading (client registration, …). */
  readonly note?: string;
  /** The provider the section's sign-in, sign-out and preference commands address. */
  readonly providerId: SubscriptionAuthProvider;
  /** Where the provider shows a signed-in account's usage, for a
   *  subscription whose replies may not say it. */
  readonly usagePage?: string;
  /** Optional advanced input-budget control for this subscription route. */
  readonly contextWindowSetting?: typeof CHATGPT_CODEX_CONTEXT_WINDOW_SETTING;
}

@customElement('subscription-section')
export class SubscriptionSection extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
      }

      .accounts:has(subscription-account-row) {
        border: var(--border-thin) solid var(--color-border);
        border-radius: var(--border-radius);
        margin-block: var(--wa-space-xs);
        padding-inline: var(--wa-space-s);
      }
      subscription-account-row + subscription-account-row {
        border-top: var(--border-thin) solid var(--border-hairline);
      }

      /* Quiet limitation note under a keyless (subscription-backed) source. */
      .keyless-source__limit {
        display: flex;
        align-items: flex-start;
        gap: var(--wa-space-xs);
        margin: 0 0 var(--wa-space-xs);
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
      }
      .keyless-source__limit wa-icon {
        flex: 0 0 auto;
        margin-top: var(--wa-space-3xs);
      }
    `,
  ];

  @property({ attribute: false }) provider!: SubscriptionSectionProvider;
  @property({ attribute: false }) auth?: SubscriptionAuthStatus;
  /** Every plan's usage the settings view holds; this section shows its
   *  accounts' entries. */
  @property({ attribute: false }) usage?: readonly PlanUsage[];

  private readonly handlePreferSubscriptionChange = (event: Event): void => {
    if (!(event.target instanceof WaSwitch)) return;
    // The switch asks for the API key, so the plan is on when it is off.
    const enabled = !event.target.checked;
    postToHost({
      command: SETTINGS_VIEW_COMMANDS.SET_SUBSCRIPTION_PREFERENCE,
      provider: this.provider.providerId,
      enabled,
    });
  };

  override render(): TemplateResult {
    const provider = this.provider;
    const copy = SUBSCRIPTION_AUTH_COPY[provider.providerId];
    const sectionId = `${provider.providerId}-subscription`;
    const headingId = `${sectionId}-heading`;
    const contextWindowSetting = provider.contextWindowSetting;
    const usagePage = provider.usagePage;
    const preferSubscription = this.auth?.preferSubscription ?? true;
    const accounts = this.auth?.accounts ?? [];
    const active = this.auth?.active?.key;
    const addAccount = renderLabeledActionButton({
      icon: ACTION_ICON.add,
      text: ACCOUNT_LIST.add,
      label: ACCOUNT_LIST.addHelp(copy.label),
      kind: 'secondary',
      onClick: () =>
        postToHost({
          command: SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION,
          provider: provider.providerId,
        }),
    });
    return html`
      <section id=${sectionId} aria-labelledby=${headingId}>
        ${renderSettingsSectionHeading({
          id: headingId,
          title: copy.subscriptionLabel,
          description: copy.connect.description,
          icon: 'circle-user',
          actions: addAccount,
        })}
        ${
          provider.note
            ? html`<p class="keyless-source__limit">
                ${waIcon('circle-info')}
                <span>${provider.note}</span>
              </p>`
            : nothing
        }
        <div class="settings-section">
          <div class="accounts" aria-live="polite">
            ${
              accounts.length === 0
                ? html`<div class="settings-row">
                    <span class="settings-row-help"
                      >${ACCOUNT_LIST.none(copy.label)}</span
                    >
                  </div>`
                : accounts.map(
                    (account) =>
                      html`<subscription-account-row
                        .provider=${provider.providerId}
                        .account=${account}
                        ?inUse=${account.signedIn && account.key === active}
                        .usage=${this.usage?.find(
                          (usage) =>
                            usage.plan ===
                              SUBSCRIPTION_ROUTES[provider.providerId] &&
                            'account' in usage &&
                            usage.account === account.key,
                        )}
                      ></subscription-account-row>`,
                  )
            }
          </div>
          ${
            active === undefined
              ? nothing
              : renderSettingsToggleRow({
                  label: ACCOUNT_LIST.useKeyLabel,
                  description: ACCOUNT_LIST.useKeyHelp(copy.modelFamily),
                  checked: !preferSubscription,
                  onChange: this.handlePreferSubscriptionChange,
                })
          }
          ${
            usagePage !== undefined && accounts.length > 0
              ? html`<div class="settings-row">
                  ${renderLabeledActionButton({
                    icon: ACTION_ICON.openExternal,
                    text: ACCOUNT_LIST.usagePage(copy.label),
                    kind: 'link',
                    onClick: () => openExternalUrl(usagePage),
                  })}
                </div>`
              : nothing
          }
          ${
            // The long explanation lives in the docs (models.md) and the
            // catalog row; the card keeps one line.
            contextWindowSetting
              ? html`<wa-details class="panel-collapsible" summary="Advanced">
                  ${renderStateSettingNumberRow(contextWindowSetting, {
                    placeholder: 'Model default',
                    // An empty field is each model's own window.
                    onEmpty: () =>
                      postStateSetting(contextWindowSetting.key, null),
                  })}
                </wa-details>`
              : nothing
          }
        </div>
      </section>
    `;
  }
}

/** Each subscription's section, keyed by the provider it signs in to; a
 *  provider without a row here does not compile. */
export const SUBSCRIPTION_SECTIONS = Object.freeze({
  /**
   * Experimental "Sign in with ChatGPT". After sign-in, the configured
   * Codex-eligible models run on the user's ChatGPT subscription (when
   * `chatgptCodex.preferSubscription` is enabled) instead of an API key.
   */
  chatgpt: Object.freeze({
    contextWindowSetting: CHATGPT_CODEX_CONTEXT_WINDOW_SETTING,
    providerId: 'chatgpt',
    // OpenAI's own word on where a person reads their plan's usage.
    usagePage: 'https://chatgpt.com/settings/usage',
  }),

  /**
   * Experimental "Sign in with Grok". After sign-in, xAI models can run on the
   * user's SuperGrok / xAI account OAuth token when `xaiGrok.preferSubscription`
   * is enabled.
   */
  grok: Object.freeze({
    note: 'Uses the public Grok CLI OAuth client, which xAI may change or revoke.',
    providerId: 'grok',
  }),
} satisfies {
  readonly [P in SubscriptionAuthProvider]: SubscriptionSectionProvider & {
    readonly providerId: P;
  };
});

declare global {
  interface HTMLElementTagNameMap {
    'subscription-section': SubscriptionSection;
  }
}
