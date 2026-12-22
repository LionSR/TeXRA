/** Message request card: "Send a message to another project", who it goes
 *  to, the message, and that its answer comes back. */

// Third-party imports
import { css, html, type CSSResult, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Local imports - shared utilities
import { messageRecipientLines, REQUEST_ASK } from '@ui/copy/requestCards';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';

// Local imports - base class
import { BaseRequestPanel } from './BaseRequestPanel';

const messageRequestPanelStyles: CSSResult = css`
  .message-request__detail {
    margin: var(--wa-space-2xs) 0;
    ${detailTextDeclarations}
    overflow-wrap: anywhere;
  }

  .message-request__message {
    margin: var(--wa-space-2xs) 0;
    ${preservedTextDeclarations}
  }
`;

@customElement('message-request-panel')
export class MessageRequestPanel extends BaseRequestPanel<'message'> {
  static override styles = [BaseRequestPanel.styles, messageRequestPanelStyles];

  protected override renderAsk(): string {
    return REQUEST_ASK.message;
  }

  override render(): TemplateResult {
    const { data } = this.permission;
    return this.renderCard(html`
      <div class="message-request__detail">
        ${messageRecipientLines(data).map(
          (line) => html`<div><bdi>${line}</bdi></div>`,
        )}
      </div>
      <div class="message-request__message" dir="auto">${data.message}</div>
      <div class="message-request__detail">${REQUEST_ASK.messageAnswer}</div>
    `);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'message-request-panel': MessageRequestPanel;
  }
}
