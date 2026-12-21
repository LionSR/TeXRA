/** Plans connected by account sign-in or a provider key. */
import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Local imports - shared styles, schemas, and templates
import { SUBSCRIPTION_AUTH_PROVIDERS } from '@texra-ai/worldline/schemas';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { postToHost } from '@ui/settings/messageDispatcher';
import { hostState } from '@ui/settings/settingsState';
import { TexraSignalElement } from '@ui/litBase';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import {
  renderSettingsRow,
  renderSettingsSectionHeading,
} from '@ui/wa/settingsSection';
import { renderStatusBadge } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Side-effect imports - register the WA button component
import '@awesome.me/webawesome/dist/components/button/button.js';

// Local imports - settings view components (importing the descriptors also
// registers the <subscription-section> element)
import '../components/profile/ProviderKeyList';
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
      .cli-agent-detail {
        overflow-wrap: anywhere;
      }
    `,
  ];

  /** Coding-agent CLIs found on this machine, when any was: a CLI the user
   *  already signed in to is a way to run a task here, like a subscription. */
  private renderCliAgents(): TemplateResult | typeof nothing {
    const agents = hostState.get().cliAgents ?? [];
    if (agents.length === 0) return nothing;
    return html`
      <section class="cli-agents-section" aria-label="Coding agent CLIs">
        ${renderSettingsSectionHeading({
          title: 'Coding agent CLIs',
          description:
            'Each uses its own sign-in and tools. Turn them on in Plugins.',
        })}
        <div class="settings-section">
          ${agents.map((agent) => {
            const id = `cli-agent-${agent.id}`;
            const detailId = `${id}-detail`;
            return renderSettingsRow({
              label: html`${waIcon(makerIcon(agent.id) ?? 'terminal')}
              ${agent.name}`,
              labelFor: id,
              helpId: detailId,
              help: html`<span class="cli-agent-detail">${agent.detail}</span>`,
              control: html`<output id=${id} aria-describedby=${detailId}>
                ${renderStatusBadge(
                  agent.enabled
                    ? { tone: 'success', label: 'On' }
                    : { label: 'Off' },
                )}
              </output>`,
            });
          })}
        </div>
      </section>
    `;
  }

  override render(): TemplateResult {
    const { subscriptionAuth: auth, subscriptionUsage: usage } =
      hostState.get();
    // Without an account or a plan there is no usage to refresh.
    const connected =
      Boolean(usage?.length) ||
      SUBSCRIPTION_AUTH_PROVIDERS.some((id) => auth?.[id]?.accounts.length);
    return html`
      <div class="subscriptions-container">
        ${
          connected
            ? renderSettingsSectionHeading({
                title: 'Subscriptions',
                actions: renderIconActionButton({
                  id: 'refresh-usage',
                  icon: ACTION_ICON.refresh,
                  label: 'Refresh usage',
                  onClick: () =>
                    postToHost({
                      command: SETTINGS_VIEW_COMMANDS.GET_SUBSCRIPTION_USAGE,
                    }),
                }),
              })
            : nothing
        }
        ${SUBSCRIPTION_AUTH_PROVIDERS.map(
          (provider) =>
            html`<subscription-section
              .provider=${SUBSCRIPTION_SECTIONS[provider]}
              .auth=${auth?.[provider]}
              .usage=${usage}
            ></subscription-section>`,
        )}
        ${this.renderCliAgents()}
        <provider-key-list section="subscriptions"></provider-key-list>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'subscriptions-tab': SubscriptionsTab;
  }
}
