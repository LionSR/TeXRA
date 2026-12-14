/**
 * One account of a subscription in Settings: its initial, its name, whether
 * it is the one in use and whether it needs a sign-in, the one action it
 * offers (use it, or sign in to it again), the rest behind its menu, and
 * what its replies said of its quota.
 */

import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared auth and usage
import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import type { KnownPlanUsage } from '@texra/shared/model/subscriptionUsage';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { postToHost } from '@ui/settings/messageDispatcher';
import { ACCOUNT_LIST } from '@ui/copy/accountAuth';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { statusGlyph } from '@ui/copy/runStatus';
import { TexraElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderActionMenu } from '@ui/wa/actionMenu';
import { renderStatusBadge, statusMarkStyles } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Side-effect imports - register WA and settings components
import '@awesome.me/webawesome/dist/components/avatar/avatar.js';
import './SubscriptionUsageRow';

type Account = SubscriptionAuthStatus['accounts'][number];

@customElement('subscription-account-row')
export class SubscriptionAccountRow extends TexraElement {
  static override styles = [
    TexraElement.styles,
    statusMarkStyles,
    css`
      :host {
        display: contents;
      }

      .account-row {
        gap: var(--wa-space-s);
      }

      wa-avatar {
        --size: 2rem;
        flex: 0 0 auto;
      }

      .settings-row-label {
        flex-wrap: wrap;
      }
    `,
  ];

  @property({ attribute: false }) provider!: SubscriptionAuthProvider;
  @property({ attribute: false }) account!: Account;
  @property({ type: Boolean }) inUse = false;
  /** What this account's replies said of its quota, when one did. */
  @property({ attribute: false }) usage?: KnownPlanUsage;
  @property({ attribute: false }) now = 0;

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
  private renderPrimary(name: string): TemplateResult | typeof nothing {
    const commands = SETTINGS_VIEW_COMMANDS;
    if (!this.account.signedIn)
      return renderLabeledActionButton({
        icon: ACTION_ICON.signIn,
        text: ACCOUNT_LIST.signIn,
        label: ACCOUNT_LIST.signInLabel(name),
        kind: 'secondary',
        onClick: () => this.post(commands.SIGN_IN_SUBSCRIPTION),
      });
    if (this.inUse) return nothing;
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
      icon: waIcon(statusGlyph({ tone: 'warning' }), {
        className: 'status-mark tone-warning',
      }),
      label: ACCOUNT_LIST.signInNeeded,
    });
    return html`<div class="settings-row account-row">
        <wa-avatar
          initials=${name.slice(0, 1).toUpperCase()}
          label=${name}
        ></wa-avatar>
        <div class="settings-row-text">
          <span class="settings-row-label">
            <bdi dir="auto">${name}</bdi>
            ${this.inUse ? renderStatusBadge({ label: ACCOUNT_LIST.inUse }) : nothing}
            ${account.signedIn ? nothing : signInNeeded}
          </span>
          <span class="settings-row-help">
            ${
              !account.signedIn
                ? ACCOUNT_LIST.signedOutHelp
                : this.inUse
                  ? ACCOUNT_LIST.inUseHelp
                  : ACCOUNT_LIST.signedInHelp
            }
          </span>
        </div>
        <div class="settings-row-control">
          ${this.renderPrimary(name)}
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
              .now=${this.now}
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
