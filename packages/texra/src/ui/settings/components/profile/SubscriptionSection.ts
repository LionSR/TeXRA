/** One subscription's sign-in card: its accounts, and the switch that bills
 *  an API key instead. */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports
import type {
  PlanUsage,
  SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import type { SubscriptionAuthStatus } from '@texra/shared/model/subscriptionAuthStatus';
import { askHost, openExternalUrl } from '@ui/settings/settingsHost';
import { ACCOUNT_LIST, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { subscriptionStatusText } from '@ui/copy/modelAccess';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import {
  renderSettingsSectionHeading,
  renderSettingsToggleRow,
} from '@ui/wa/settingsSection';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import './SubscriptionAccountRow';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

/** What a subscription's card adds to the shared one. */
const SUBSCRIPTION_SECTIONS: Readonly<
  Record<
    SubscriptionAuthProvider,
    {
      /** Caveat shown under the heading. */
      readonly note?: string;
      /** Where the provider shows a signed-in account's usage, for a
       *  subscription whose replies may not say it. */
      readonly usagePage?: string;
    }
  >
> = {
  chatgpt: { usagePage: 'https://chatgpt.com/settings/usage' },
  grok: {
    note: 'Uses the public Grok CLI OAuth client, which xAI may change or revoke.',
  },
};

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
  /** Undefined until the host has read the accounts. */
  @property({ attribute: false }) auth?: SubscriptionAuthStatus;
  /** What each account's replies said of its quota, by account key. */
  @property({ attribute: false }) usage?: Readonly<Record<string, PlanUsage>>;

  override render(): TemplateResult {
    const provider = this.provider;
    const copy = SUBSCRIPTION_AUTH_COPY[provider];
    const sectionId = `${provider}-subscription`;
    const headingId = `${sectionId}-heading`;
    const { note, usagePage } = SUBSCRIPTION_SECTIONS[provider];
    const { auth } = this;
    const active = auth?.active?.key;
    const accounts = (auth?.accounts ?? []).toSorted(
      (a, b) => Number(b.key === active) - Number(a.key === active),
    );
    const addAccount = renderLabeledActionButton({
      icon: ACTION_ICON.add,
      text: ACCOUNT_LIST.add,
      label: ACCOUNT_LIST.addHelp(copy.label),
      kind: 'secondary',
      onClick: () => askHost((host) => host.signInSubscription({ provider })),
    });
    return html`
      <section id=${sectionId} aria-labelledby=${headingId}>
        ${renderSettingsSectionHeading({
          id: headingId,
          title: html`${waIcon(makerIcon(provider) ?? 'comments')} ${copy.label}`,
          description:
            auth && accounts.length > 0
              ? subscriptionStatusText(provider, auth)
              : copy.connect.description,
          actions: auth && addAccount,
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
          ${auth ? nothing : renderLoadingState('Loading accounts…')}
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
            auth === undefined || active === undefined
              ? nothing
              : renderSettingsToggleRow({
                  label: ACCOUNT_LIST.useKeyLabel,
                  description: ACCOUNT_LIST.useKeyHelp(copy.modelFamily),
                  checked: !auth.preferSubscription,
                  onChange: (useKey) =>
                    askHost((host) =>
                      host.setSubscriptionPreference({
                        provider,
                        enabled: !useKey,
                      }),
                    ),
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
