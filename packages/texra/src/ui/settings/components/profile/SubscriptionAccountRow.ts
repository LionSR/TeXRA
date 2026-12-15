/**
 * One account of a subscription in Settings: its initial and name, badges
 * for the one in use and one that needs a sign-in, the one action it offers
 * (use it, or sign in to it again), the rest behind its menu, and what its
 * replies said of its quota.
 */

import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared auth and usage
import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { postToHost } from '@ui/settings/messageDispatcher';
import { ACCOUNT_LIST } from '@ui/copy/accountAuth';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { TexraElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderActionMenu } from '@ui/wa/actionMenu';
import { renderStatusBadge } from '@ui/wa/statusIcons';

// Side-effect imports - register WA and settings components
import '@awesome.me/webawesome/dist/components/avatar/avatar.js';
import './SubscriptionUsageRow';

type Account = SubscriptionAuthStatus['accounts'][number];

@customElement('subscription-account-row')
export class SubscriptionAccountRow extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
      }

      .account-row {
        gap: var(--wa-space-s);
      }

      wa-avatar {
        --size: 1.65rem;
        flex: 0 0 auto;
      }

      .account-row wa-avatar::part(base) {
        background: var(--color-bg-secondary);
        color: var(--color-text-secondary);
      }
      .current wa-avatar::part(base) {
        background: color-mix(
          in srgb,
          var(--wa-color-brand-fill-loud) 12%,
          transparent
        );
        color: var(--wa-color-brand-on-quiet);
      }
      .settings-row-label bdi {
        overflow-wrap: anywhere;
      }
      .settings-row-label {
        flex: 1 1 auto;
        flex-wrap: wrap;
        min-width: 0;
      }
    `,
  ];

  @property({ attribute: false }) provider!: SubscriptionAuthProvider;
  @property({ attribute: false }) account!: Account;
  @property({ type: Boolean }) inUse = false;
  /** What this account's replies said of its quota, when one did. */
  @property({ attribute: false }) usage?: PlanUsage;

  /** Post an account command for this row's account. */
  private post(
    command:
      | typeof SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION
      | typeof SETTINGS_VIEW_COMMANDS.SIGN_OUT_SUBSCRIPTION
      | typeof SETTINGS_VIEW_COMMANDS.USE_SUBSCRIPTION_ACCOUNT
      | typeof SETTINGS_VIEW_COMMANDS.REMOVE_SUBSCRIPTION_ACCOUNT,
  ): void {
    postToHost({
      command,
      provider: this.provider,
      account: this.account.key,
    });
  }

  /** The one action the row offers: use a signed-in account that is not in
   *  use, or sign in to a signed-out one again. */
  private renderPrimary(name: string): TemplateResult {
    const commands = SETTINGS_VIEW_COMMANDS;
    if (!this.account.signedIn)
      return renderLabeledActionButton({
        icon: ACTION_ICON.signIn,
        text: ACCOUNT_LIST.signIn,
        label: ACCOUNT_LIST.signInLabel(name),
        kind: 'secondary',
        onClick: () => this.post(commands.SIGN_IN_SUBSCRIPTION),
      });
    return renderLabeledActionButton({
      text: ACCOUNT_LIST.use,
      label: ACCOUNT_LIST.useLabel(name),
      kind: 'secondary',
      onClick: () => this.post(commands.USE_SUBSCRIPTION_ACCOUNT),
    });
  }

  override render(): TemplateResult {
    const account = this.account;
    const name = subscriptionAccountLabel(this.provider, account);
    const commands = SETTINGS_VIEW_COMMANDS;
    const signInNeeded = renderStatusBadge({
      tone: 'warning',
      label: ACCOUNT_LIST.signInNeeded,
    });
    return html`<div
        class="settings-row account-row ${this.inUse ? 'current' : ''}"
      >
        <wa-avatar
          initials=${name.slice(0, 1).toUpperCase()}
          label=${name}
        ></wa-avatar>
        <span class="settings-row-label">
          <bdi dir="auto">${name}</bdi>
          ${account.signedIn ? nothing : signInNeeded}
        </span>
        <div class="settings-row-control">
          ${this.inUse ? renderStatusBadge({ tone: 'success', label: ACCOUNT_LIST.inUse }) : this.renderPrimary(name)}
          ${renderActionMenu({
            trigger: {
              id: `account-menu-${this.provider}-${account.key}`,
              icon: ACTION_ICON.more,
              label: ACCOUNT_LIST.moreLabel(name),
            },
            // Only a signed-out account can be removed.
            items: account.signedIn
              ? [
                  {
                    label: ACCOUNT_LIST.signOut,
                    activate: () => this.post(commands.SIGN_OUT_SUBSCRIPTION),
                  },
                ]
              : [
                  {
                    icon: ACTION_ICON.delete,
                    label: ACCOUNT_LIST.remove,
                    variant: 'danger',
                    activate: () =>
                      this.post(commands.REMOVE_SUBSCRIPTION_ACCOUNT),
                  },
                ],
          })}
        </div>
      </div>
      ${
        this.usage
          ? html`<subscription-usage-row
              .snapshot=${this.usage}
            ></subscription-usage-row>`
          : nothing
      }`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'subscription-account-row': SubscriptionAccountRow;
  }
}
