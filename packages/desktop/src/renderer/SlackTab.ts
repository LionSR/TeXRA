// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';

// Local imports - shared settings controls
import type { SlackPage } from '../shared/desktopSlackMessages';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { TexraSignalElement } from '@ui/litBase';
import { postToMain } from './messageRoutes';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import '@ui/wa/CopyButton';
import {
  renderSettingsRow,
  renderSettingsSectionHeading,
} from '@ui/wa/settingsSection';

/** Data handling also belongs in the desktop Privacy panel. */
export const slackPrivacy = () =>
  renderSettingsSectionHeading({
    title: 'Slack',
    icon: 'shield',
    description:
      'Slack sends events for channels @texra joins. TeXRA Cloud discards unrelated events, queues your requests and clicks until delivery and keeps receipts for up to 24 hours. Encrypted tokens and the channel and thread IDs for follow-ups stay until you disconnect. Searches, replies and files pass through TeXRA Cloud. Your model provider receives the Slack context used for a task.',
  });

@customElement('slack-tab')
export class SlackTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
        overflow-wrap: anywhere;
      }
      .sign-in-link {
        display: flex;
        align-items: center;
        gap: var(--wa-space-xs);
        margin-block: var(--wa-space-2xs) var(--wa-space-m);
      }
      wa-input {
        flex: 1;
        min-width: 0;
      }
    `,
  ];

  @state() page?: typeof SlackPage.Type;
  override connectedCallback(): void {
    super.connectedCallback();
    postToMain({ command: 'desktop:slack', action: 'read' });
  }

  override render(): TemplateResult {
    if (!this.page) return renderLoadingState('Loading Slack settings…');
    const { connection, signInUrl } = this.page;
    const personal = connection?.member;
    const connect = renderLabeledActionButton({
      icon: ACTION_ICON.openExternal,
      text: personal
        ? 'Reconnect'
        : connection
          ? 'Enable access'
          : 'Connect Slack',
      kind: 'primary',
      onClick: () =>
        postToMain({ command: 'desktop:slack', action: 'connect' }),
    });
    return html`
      <div class="tab-content-container">
        <div class="settings-section" aria-live="polite">
          ${
            signInUrl
              ? html`
                  ${renderSettingsRow({
                    label: 'Waiting for Slack',
                    help: 'Approve in your browser, or copy this link into another browser on this computer.',
                    control: renderLabeledActionButton({
                      text: 'Cancel',
                      kind: 'secondary',
                      onClick: () =>
                        postToMain({
                          command: 'desktop:slack',
                          action: 'cancel',
                        }),
                    }),
                  })}
                  <div class="sign-in-link">
                    <wa-input
                      size="s"
                      label="Slack sign-in link"
                      readonly
                      .value=${signInUrl}
                    ></wa-input>
                    <copy-button
                      .text=${signInUrl}
                      .label=${'Copy sign-in link'}
                      .look=${'labeled'}
                    ></copy-button>
                  </div>
                `
              : connection
                ? renderSettingsRow({
                    label: `Connected to ${connection.name}`,
                    help: personal
                      ? `Signed in as @${personal}.`
                      : 'Messaging is connected.',
                    control: renderLabeledActionButton({
                      text: 'Disconnect',
                      kind: 'secondary',
                      onClick: () =>
                        postToMain({
                          command: 'desktop:slack',
                          action: 'disconnect',
                        }),
                    }),
                  })
                : renderSettingsRow({
                    label: 'Connect your workspace',
                    help: 'Choose a Slack account in your browser. Each account can connect to one computer at a time.',
                    control: connect,
                  })
          }
        </div>
        <div class="settings-section">
          ${renderSettingsSectionHeading({
            title: '@texra in Slack',
            icon: 'comments',
            description:
              'DM @texra to continue your main conversation with Bot. In a channel, mention @texra once, then reply in the same thread.',
          })}
          ${renderSettingsSectionHeading({
            title: 'Personal Slack access',
            icon: 'user',
            description:
              'Bot can search your channels and messages on request. Channel requests include nearby messages from that channel only. Everyone there can see replies. You review messages sent as you.',
            actions: connection && !signInUrl ? connect : nothing,
          })}
          ${renderSettingsSectionHeading({
            title: 'Delivery',
            icon: 'shield',
            description:
              'Keep TeXRA Desktop running. TeXRA Cloud holds incoming messages until delivery or for 24 hours, whichever comes first. Work runs on this computer.',
          })}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'slack-tab': SlackTab;
  }
}
