// Third-party imports
import { css, html, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';

// Local imports - shared settings controls
import type { SlackPage } from '../shared/desktopSlackMessages';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SIGN_IN_PROMPT } from '@ui/copy/accountAuth';
import { TexraSignalElement } from '@ui/litBase';
import { postToMain } from './messageRoutes';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import '@ui/wa/CopyButton';
import {
  renderSettingsRow,
  renderSettingsSectionHeading,
} from '@ui/wa/settingsSection';

/** Data handling also belongs in the desktop Privacy panel. */
export const slackPrivacy = () =>
  renderSettingsSectionHeading({
    title: 'Slack',
    description:
      'Slack sends events for channels @texra joins. TeXRA Cloud discards unrelated events, queues your requests and clicks until delivery and keeps receipts for up to 24 hours. Encrypted tokens and the channel and thread IDs for follow-ups stay until you disconnect. Searches, replies and files pass through TeXRA Cloud. Your model provider receives the Slack context used for a task.',
  });

/** What to know before using Bot from Slack, one line each. */
const SLACK_NOTES = [
  ['comment', 'DM @texra, or mention it once in a channel and reply there.'],
  [
    'magnifying-glass',
    'Bot searches your Slack only when asked. In a channel it also reads nearby messages, and everyone there sees its replies.',
  ],
  [
    'user',
    'It sends messages as you when you ask, without showing the text first.',
  ],
  ['clock', 'Keep TeXRA Desktop running. Undelivered messages wait 24 hours.'],
] as const;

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
        /* The input's label stands above it: the button lines up with the
           field. */
        align-items: flex-end;
        gap: var(--wa-space-xs);
        margin-block: var(--wa-space-2xs) var(--wa-space-m);
      }
      .slack-notes {
        display: grid;
        gap: var(--wa-space-xs);
        margin: 0;
        padding: 0;
        list-style: none;
        color: var(--color-text-secondary);
      }
      .slack-notes li {
        display: flex;
        gap: var(--wa-space-xs);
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
                      .label=${SIGN_IN_PROMPT.copyLinkLabel}
                      .look=${'labeled'}
                    ></copy-button>
                  </div>
                `
              : connection
                ? renderSettingsRow({
                    label: `Connected to ${connection.name}`,
                    help: personal ? `Signed in as @${personal}.` : undefined,
                    control: html`${connect}
                    ${renderLabeledActionButton({
                      text: 'Disconnect',
                      kind: 'secondary',
                      onClick: () =>
                        postToMain({
                          command: 'desktop:slack',
                          action: 'disconnect',
                        }),
                    })}`,
                  })
                : renderSettingsRow({
                    label: 'Connect your workspace',
                    help: 'Each account connects to one computer at a time.',
                    control: connect,
                  })
          }
        </div>
        <ul class="slack-notes">
          ${SLACK_NOTES.map(
            ([icon, text]) =>
              html`<li>${waIcon(icon)}<span>${text}</span></li>`,
          )}
        </ul>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'slack-tab': SlackTab;
  }
}
