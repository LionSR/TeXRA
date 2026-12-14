/**
 * Subscription sign-in on the Models page: ChatGPT and Grok. Kimi Code and
 * GLM Coding Plan are API keys, so they live on their provider rows above,
 * with their usage meters.
 */

import { html, css, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Local imports - shared styles, schemas, and templates
import { SUBSCRIPTION_AUTH_PROVIDERS } from '@texra-ai/worldline/schemas';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { postToHost } from '@ui/settings/messageDispatcher';
import { hostState } from '@ui/settings/settingsState';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderSettingsSectionHeading } from '@ui/wa/settingsSection';

// Side-effect imports - register the WA button component
import '@awesome.me/webawesome/dist/components/button/button.js';

// Local imports - settings view components (importing the descriptors also
// registers the <subscription-section> element)
import { SUBSCRIPTION_SECTIONS } from '../components/profile/SubscriptionSection';

@customElement('subscriptions-tab')
export class SubscriptionsTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
      }

      /* max-width and centering provided by .tab-content-container */
    `,
  ];

  // The coding plans' usage meters on the provider rows above, and each
  // subscription account's below, read this request's snapshots.
  override connectedCallback(): void {
    super.connectedCallback();
    postToHost({
      command: SETTINGS_VIEW_COMMANDS.GET_SUBSCRIPTION_USAGE,
      forceRefresh: false,
    });
  }

  override render(): TemplateResult {
    const { subscriptionAuth: auth, subscriptionUsage: usage } =
      hostState.get();
    return html`
      <div class="subscriptions-container">
        ${renderSettingsSectionHeading({
          title: 'Subscriptions',
          description:
            'Run models on a ChatGPT or Grok plan you already pay for. Usage refreshes when this page opens.',
          icon: 'gem',
          actions: renderLabeledActionButton({
            icon: ACTION_ICON.refresh,
            text: 'Refresh usage',
            kind: 'secondary',
            onClick: () =>
              postToHost({
                command: SETTINGS_VIEW_COMMANDS.GET_SUBSCRIPTION_USAGE,
                forceRefresh: true,
              }),
          }),
        })}
        ${SUBSCRIPTION_AUTH_PROVIDERS.map(
          (provider) =>
            html`<subscription-section
              .provider=${SUBSCRIPTION_SECTIONS[provider]}
              .auth=${auth?.[provider]}
              .usage=${usage}
            ></subscription-section>`,
        )}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'subscriptions-tab': SubscriptionsTab;
  }
}
