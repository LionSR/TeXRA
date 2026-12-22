/**
 * Subscription sign-in and routing preference for one provider.
 *
 * ChatGPT and Grok render the identical card: its heading with Add account,
 * one row per account kept on this machine (`subscription-account-row`) with
 * the one in use marked, and, once there is an account, the switch that
 * bills an API key instead. The markup is written once. Its words are the
 * account copy every host shows (`SUBSCRIPTION_AUTH_COPY`);
 * {@link SUBSCRIPTION_SECTIONS} holds only what differs otherwise.
 */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared auth

// Local imports - shared styles
import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import type { SubscriptionAuthStatus } from '@texra/shared/model/subscriptionAuthStatus';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { openExternalUrl, postToHost } from '@ui/settings/messageDispatcher';
import { ACCOUNT_LIST, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { subscriptionStatusText } from '@ui/copy/modelAccess';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import {
  renderSettingsSectionHeading,
  renderSettingsToggleRow,
} from '@ui/wa/settingsSection';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Side-effect imports - register WA and settings components
import '@awesome.me/webawesome/dist/components/button/button.js';
import './SubscriptionAccountRow';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

/** What a subscription's section adds to the shared one, keyed by the provider
 *  it signs in to; a provider without a row here does not compile. */
const SUBSCRIPTION_SECTIONS: Readonly<
  Record<
    SubscriptionAuthProvider,
    {
      /** Caveat shown under the heading (client registration, …). */
      readonly note?: string;
      /** Where the provider shows a signed-in account's usage, for a
       *  subscription whose replies may not say it. */
      readonly usagePage?: string;
    }
  >
> = Object.freeze({
  /**
   * Experimental "Sign in with ChatGPT". After sign-in, the configured
   * Codex-eligible models run on the user's ChatGPT subscription (when
   * `chatgptCodex.preferSubscription` is enabled) instead of an API key.
   */
  chatgpt: Object.freeze({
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
  }),
});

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
        border-top: var(--border-thin) solid var(--color-border);
      }

      /* Quiet limitation note under a keyless (subscription-backed) source. */
      .keyless-source__limit {
        display: flex;
        align-items: flex-start;
        gap: var(--wa-space-xs);
        margin: 0 0 var(--wa-space-xs);
        ${detailTextDeclarations}
      }
      .keyless-source__limit wa-icon {
        flex: 0 0 auto;
        margin-top: var(--wa-space-3xs);
      }
    `,
  ];

  @property({ attribute: false }) provider!: SubscriptionAuthProvider;
  @property({ attribute: false }) auth?: SubscriptionAuthStatus;
  /** What each account's replies said of its quota, by account key. */
  @property({ attribute: false }) usage?: Readonly<Record<string, PlanUsage>>;

  private readonly handlePreferSubscriptionChange = (useKey: boolean): void => {
    // The switch asks for the API key, so the plan is on when it is off.
    const enabled = !useKey;
    postToHost({
      command: SETTINGS_VIEW_COMMANDS.SET_SUBSCRIPTION_PREFERENCE,
      provider: this.provider,
      enabled,
    });
  };

  override render(): TemplateResult {
    const provider = this.provider;
    const copy = SUBSCRIPTION_AUTH_COPY[provider];
    const sectionId = `${provider}-subscription`;
    const headingId = `${sectionId}-heading`;
    const { note, usagePage } = SUBSCRIPTION_SECTIONS[provider];
    const preferSubscription = this.auth?.preferSubscription ?? true;
    const active = this.auth?.active?.key;
    const accounts = (this.auth?.accounts ?? []).toSorted(
      (a, b) => Number(b.key === active) - Number(a.key === active),
    );
    const addAccount = renderLabeledActionButton({
      icon: ACTION_ICON.add,
      text: ACCOUNT_LIST.add,
      label: ACCOUNT_LIST.addHelp(copy.label),
      kind: 'secondary',
      onClick: () =>
        postToHost({
          command: SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION,
          provider,
        }),
    });
    return html`
      <section id=${sectionId} aria-labelledby=${headingId}>
        ${renderSettingsSectionHeading({
          id: headingId,
          title: html`${waIcon(makerIcon(provider) ?? 'comments')} ${copy.label}`,
          description:
            this.auth && accounts.length > 0
              ? subscriptionStatusText(provider, this.auth)
              : copy.connect.description,
          actions: addAccount,
        })}
        ${
          note
            ? html`<p class="keyless-source__limit">
                ${waIcon('circle-info')}
                <span>${note}</span>
              </p>`
            : nothing
        }
        <div class="settings-section">
          <div class="accounts" aria-live="polite">
            ${accounts.map(
              (account) =>
                html`<subscription-account-row
                  .provider=${provider}
                  .account=${account}
                  ?inUse=${account.signedIn && account.key === active}
                  .usage=${this.usage?.[account.key]}
                ></subscription-account-row>`,
            )}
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
        </div>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'subscription-section': SubscriptionSection;
  }
}
