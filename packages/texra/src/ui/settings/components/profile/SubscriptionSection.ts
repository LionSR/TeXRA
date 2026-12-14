/**
 * Subscription sign-in and routing preference for one provider.
 *
 * ChatGPT (Codex) and Grok (xAI) render the identical section — one row per
 * account signed in on this machine with the one in use marked, a row that
 * adds an account, and, once there is an account, a switch that bills an
 * API key instead — so the markup is written once. Its words are the
 * account copy every host shows (`SUBSCRIPTION_AUTH_COPY`); the descriptor
 * ({@link SubscriptionSectionProvider}) holds only what differs otherwise.
 */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared auth

// Local imports - shared styles
import {
  CHATGPT_CODEX_CONTEXT_WINDOW_SETTING,
  type SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { postToHost } from '@ui/settings/messageDispatcher';
import { ACCOUNT_LIST, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import {
  renderSettingsSectionHeading,
  renderSettingsToggleRow,
} from '@ui/wa/settingsSection';
import { statusGlyph } from '@ui/copy/runStatus';
import { renderStatusBadge, statusMarkStyles } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - settings view components
import {
  postStateSetting,
  renderStateSettingNumberRow,
} from '../shared/stateSettingRows';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

/** Everything one provider contributes to the shared section. */
interface SubscriptionSectionProvider {
  /** Caveat shown under the heading (client registration, …). */
  readonly note?: string;
  /** The provider the section's sign-in, sign-out and preference commands address. */
  readonly providerId: SubscriptionAuthProvider;
  /** Optional advanced input-budget control for this subscription route. */
  readonly contextWindowSetting?: typeof CHATGPT_CODEX_CONTEXT_WINDOW_SETTING;
}

@customElement('subscription-section')
export class SubscriptionSection extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    statusMarkStyles,
    css`
      :host {
        display: block;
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

  /** Post an account command of this section's provider. */
  private post(
    command:
      | typeof SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION
      | typeof SETTINGS_VIEW_COMMANDS.SIGN_OUT_SUBSCRIPTION
      | typeof SETTINGS_VIEW_COMMANDS.USE_SUBSCRIPTION_ACCOUNT
      | typeof SETTINGS_VIEW_COMMANDS.REMOVE_SUBSCRIPTION_ACCOUNT,
    account: string,
  ): void {
    postToHost({ command, provider: this.provider.providerId, account });
  }

  /** One account's row: its name, whether it is the one in use, and what
   *  can be done with it (use or sign out; sign in again or remove). */
  private renderAccount(
    account: SubscriptionAuthStatus['accounts'][number],
    inUse: boolean,
  ): TemplateResult {
    const name = subscriptionAccountLabel(this.provider.providerId, account);
    const { key } = account;
    const commands = SETTINGS_VIEW_COMMANDS;
    const tone = account.signedIn ? 'success' : 'warning';
    return html`<div class="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-label">
          ${waIcon(statusGlyph({ tone }), { className: `status-mark tone-${tone}` })}
          <bdi dir="auto">${name}</bdi>
          ${inUse ? renderStatusBadge({ label: ACCOUNT_LIST.inUse }) : nothing}
        </span>
        <span class="settings-row-help">
          ${
            !account.signedIn
              ? ACCOUNT_LIST.signedOutHelp
              : inUse
                ? ACCOUNT_LIST.inUseHelp
                : ACCOUNT_LIST.signedInHelp
          }
        </span>
      </div>
      <div class="settings-row-control">
        ${
          account.signedIn
            ? html`${
                inUse
                  ? nothing
                  : renderLabeledActionButton({
                      text: ACCOUNT_LIST.use,
                      label: ACCOUNT_LIST.useLabel(name),
                      kind: 'primary',
                      onClick: () =>
                        this.post(commands.USE_SUBSCRIPTION_ACCOUNT, key),
                    })
              }
              ${renderLabeledActionButton({
                text: ACCOUNT_LIST.signOut,
                label: ACCOUNT_LIST.signOutLabel(name),
                kind: 'secondary',
                onClick: () => this.post(commands.SIGN_OUT_SUBSCRIPTION, key),
              })}`
            : html`${renderLabeledActionButton({
                icon: ACTION_ICON.signIn,
                text: ACCOUNT_LIST.signIn,
                label: ACCOUNT_LIST.signInLabel(name),
                kind: 'primary',
                onClick: () => this.post(commands.SIGN_IN_SUBSCRIPTION, key),
              })}
              ${renderLabeledActionButton({
                text: ACCOUNT_LIST.remove,
                label: ACCOUNT_LIST.removeLabel(name),
                kind: 'secondary',
                onClick: () =>
                  this.post(commands.REMOVE_SUBSCRIPTION_ACCOUNT, key),
              })}`
        }
      </div>
    </div>`;
  }

  override render(): TemplateResult {
    const provider = this.provider;
    const copy = SUBSCRIPTION_AUTH_COPY[provider.providerId];
    const sectionId = `${provider.providerId}-subscription`;
    const headingId = `${sectionId}-heading`;
    const contextWindowSetting = provider.contextWindowSetting;
    const preferSubscription = this.auth?.preferSubscription ?? true;
    const accounts = this.auth?.accounts ?? [];
    const active = this.auth?.active?.key;
    return html`
      <section id=${sectionId} aria-labelledby=${headingId}>
        ${renderSettingsSectionHeading({
          id: headingId,
          title: copy.subscriptionLabel,
          description: copy.connect.description,
          icon: 'circle-user',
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
          ${
            accounts.length === 0
              ? nothing
              : renderSettingsToggleRow({
                  label: 'Use an API key instead',
                  description: `Bill ${copy.modelFamily} to your API key while this plan stays signed in.`,
                  checked: !preferSubscription,
                  onChange: this.handlePreferSubscriptionChange,
                })
          }
          <div aria-live="polite">
            ${accounts.map((account) =>
              this.renderAccount(account, account.key === active),
            )}
          </div>
          <div class="settings-row">
            <div class="settings-row-text">
              <span class="settings-row-label">
                ${accounts.length === 0 ? 'Account' : ACCOUNT_LIST.add}
              </span>
              <span class="settings-row-help">
                ${
                  accounts.length === 0
                    ? copy.signInDescription
                    : ACCOUNT_LIST.addHelp(copy.label)
                }
              </span>
            </div>
            <div class="settings-row-control">
              ${renderLabeledActionButton({
                icon: ACTION_ICON.signIn,
                text:
                  accounts.length === 0 ? copy.signInLabel : ACCOUNT_LIST.add,
                label: copy.signInLabel,
                kind: accounts.length === 0 ? 'primary' : 'secondary',
                onClick: () =>
                  postToHost({
                    command: SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION,
                    provider: provider.providerId,
                  }),
              })}
            </div>
          </div>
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
