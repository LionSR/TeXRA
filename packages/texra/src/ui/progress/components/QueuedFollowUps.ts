// Third-party imports
import {
  truncateWithEllipsis,
  type RunId,
  type RunView,
} from '@texra-ai/worldline/schemas';
import {
  REMOVE_QUEUED_LABEL,
  queuedMessagesTitle,
  queuedSender,
} from '@ui/copy/queuedMessages';
import { html, css, nothing, type TemplateResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { customElement, property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register WA icon component
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

// Local imports - shared styles
import { TexraElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Web Awesome native components
import '@awesome.me/webawesome/dist/components/details/details.js';

const MAX_MESSAGE_LENGTH = 200;

@customElement('queued-follow-ups')
export class QueuedFollowUps extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        max-width: 100%;
        min-width: 0;
      }

      /* Info-style collapsible for queued messages */
      .queued-follow-ups-list {
        display: flex;
        flex-direction: column;
        gap: var(--wa-space-3xs);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .queued-follow-up-item {
        display: flex;
        align-items: flex-start;
        gap: var(--wa-space-2xs);
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
        font-size: var(--font-size);
        line-height: var(--line-height-normal);
        background-color: var(--wa-color-surface-default);
        border-radius: var(--border-radius);
        border: var(--border-thin) solid var(--color-border);
        min-width: 0;
      }

      .queued-follow-up-icon {
        flex-shrink: 0;
        font-size: var(--font-size-icon);
        line-height: var(--line-height-normal);
        margin-top: var(--border-thin);
        color: var(--wa-color-brand-border-quiet);
      }

      .queued-follow-up-text {
        flex: 1;
        min-width: 0;
        ${preservedTextDeclarations}
        text-align: start;
        color: var(--wa-color-text-normal);
      }

      .queued-follow-up-sender {
        font-weight: var(--font-weight-medium);
      }
    `,
  ];

  /** The run whose queue this lists. */
  @property({ attribute: false }) runId!: RunId;

  /** The run's queued follow-ups, in order, each under its own id. */
  @property({ attribute: false }) followUps: RunView['queuedFollowUps'] = [];

  private truncateMessage(message: string): {
    display: string;
    full: string | undefined;
  } {
    if (message.length <= MAX_MESSAGE_LENGTH) {
      return { display: message, full: undefined };
    }
    const display = truncateWithEllipsis(message, MAX_MESSAGE_LENGTH);
    return {
      display,
      // The cheap length guard above counts UTF-16 code units, while the
      // shared truncator counts graphemes. Do not add a redundant tooltip or
      // tab stop when emoji or combining marks made the guard conservative.
      full: display === message ? undefined : message,
    };
  }

  override render(): TemplateResult | typeof nothing {
    // Empty queue renders nothing. The layout fix lives in SessionComposer,
    // which only mounts this element when messages exist — Lit's `nothing`
    // clears shadow content but the host stays in the parent's layout, so a
    // mounted-but-empty host would still consume the parent's flex gap.
    if (this.followUps.length === 0) return nothing;
    const summary = queuedMessagesTitle(this.followUps.length);
    return html`
      <wa-details class="panel-collapsible" summary=${summary} open>
        <ol class="queued-follow-ups-list" aria-label="Queued messages">
          ${repeat(
            this.followUps,
            ({ followUpId }) => followUpId,
            ({ followUpId, text, from, due, removable }) => {
              const { display, full } = this.truncateMessage(text);
              const itemId = `queued-follow-up-${followUpId}`;
              const note = due !== undefined;
              return html`
                <li
                  id=${itemId}
                  class="queued-follow-up-item"
                  tabindex=${full ? '0' : nothing}
                >
                  ${waIcon(note ? 'clock' : 'comment', {
                    className: 'queued-follow-up-icon',
                  })}
                  <bdi class="queued-follow-up-text"
                    >${
                      from === undefined
                        ? nothing
                        : html`<span class="queued-follow-up-sender"
                            >${queuedSender(from)}</span
                          > `
                    }${display}</bdi
                  >
                  ${
                    removable
                      ? renderIconActionButton({
                          id: `remove-${itemId}`,
                          icon: 'xmark',
                          label: note
                            ? REMOVE_QUEUED_LABEL.note
                            : REMOVE_QUEUED_LABEL.message,
                          kind: 'ghost',
                          onClick: () =>
                            this.dispatchEvent(
                              SessionUiEvents.runtime({
                                kind: 'followUp.remove',
                                runId: this.runId,
                                id: followUpId,
                              }),
                            ),
                        })
                      : nothing
                  }
                </li>
                ${
                  full
                    ? html`<wa-tooltip for=${itemId} dir="auto"
                        >${full}</wa-tooltip
                      >`
                    : nothing
                }
              `;
            },
          )}
        </ol>
      </wa-details>
    `;
  }
}
