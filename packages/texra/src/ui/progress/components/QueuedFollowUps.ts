/** The messages waiting for a run, over its composer. Each reads as it will
 *  in the conversation, says when the run reads it, and can be edited or
 *  cancelled until then when a person sent it. */
// Third-party imports
import type { Signal } from '@lit-labs/signals';
import { html, css, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import {
  runViewOf,
  type QueuedMessage,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import type { MessageSender } from '@texra-ai/worldline/transcript';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

// Local imports - copy and state
import {
  messageDraft,
  type FollowUpDraft,
} from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import {
  QUEUED_ACTION,
  queuedMessageFacts,
  queuedMessagesTitle,
} from '@ui/copy/queuedMessages';
import { SessionUiEvents } from '@ui/progress/uiEvents';

// Local imports - rendering
import {
  formatMessageLine,
  formatRunMessageTemplate,
  type MessageRuns,
} from '@ui/progress/formatters/logFormatters/messageFormatters';
import { messageLineStyles } from '@ui/progress/styles/logStyles';
import { designTokens } from '@ui/styles';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { renderIconActionButton } from '@ui/wa/actionButtons';

@customElement('queued-follow-ups')
export class QueuedFollowUps extends LitElement {
  static override styles = [
    designTokens,
    ...messageLineStyles,
    css`
      :host {
        display: block;
      }

      /* A long queue scrolls, so the composer stays in reach. Positioned, so
         that it also contains its buttons' hidden labels. */
      .queued-messages {
        position: relative;
        max-height: min(30vh, 16em);
        margin: 0;
        padding: 0 var(--wa-space-2xs);
        overflow-y: auto;
        list-style: none;
      }

      .queued-message {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: start;
        column-gap: var(--wa-space-2xs);
        padding-block: var(--wa-space-3xs);
      }

      .queued-message + .queued-message {
        border-block-start: var(--border-thin) solid var(--color-border);
      }

      /* The transcript's gap after a line does not apply beside one. */
      .queued-message > :not(.activity-row) {
        margin-block-start: 0;
      }

      .queued-message-actions {
        display: flex;
      }

      /* What a person typed is plain text, as in the conversation. */
      .queued-message-text {
        ${preservedTextDeclarations}
      }

      /* Under the message's text, past its icon. */
      .queued-message-facts {
        grid-column: 1;
        padding-inline-start: calc(var(--font-size-icon) + var(--wa-space-xs));
        ${captionDeclarations}
      }
    `,
  ];

  /** The run whose queue this lists. */
  @property({ attribute: false }) run!: RunView;
  /** Its session, which holds the runs that sent to it. */
  @property({ attribute: false })
  snapshots?: Signal.State<SessionView | null>;
  /** What the app's own agent is called where it answers as a bot. */
  @property({ attribute: false }) bot?: string;

  /** Take the message out of the queue, into the composer as `draft` or for
   *  good. */
  private takeOut(id: string, draft?: FollowUpDraft): void {
    this.dispatchEvent(
      SessionUiEvents.runtime({
        kind: 'followUp.remove',
        runId: this.run.id,
        id,
        ...(draft && { draft }),
      }),
    );
  }

  private renderLine(message: QueuedMessage): TemplateResult {
    const { followUpId: id, sender, text } = message;
    if (sender === undefined)
      return formatMessageLine({
        iconName: 'comment',
        text: text.trim(),
        body: (typed) => html`<div class="queued-message-text">${typed}</div>`,
      });
    return formatRunMessageTemplate({ id, text }, sender, this.runsOf(sender));
  }

  /** The runs a message is between, while its sender still exists. */
  private runsOf(sender: MessageSender): MessageRuns | undefined {
    const view = this.snapshots?.get();
    if (!view?.historyId || sender.kind !== 'run') return undefined;
    const { listing, historyId } = view;
    const from = runViewOf(listing, sender.runId);
    if (!from || from.createdAt !== sender.createdAt) return undefined;
    return { from, to: this.run, opens: 'from', historyId, bot: this.bot };
  }

  private renderActions(message: QueuedMessage): TemplateResult {
    const { followUpId: id, sender, text, media, skills } = message;
    return html`<span class="queued-message-actions"
      >${
        // The composer holds text and attachments. A message with skills
        // would lose them there.
        sender === undefined && skills === undefined
          ? renderIconActionButton({
              id: `edit-${id}`,
              icon: ACTION_ICON.edit,
              label: QUEUED_ACTION.edit,
              kind: 'ghost',
              onClick: () => this.takeOut(id, messageDraft(text, media)),
            })
          : nothing
      }${renderIconActionButton({
        id: `cancel-${id}`,
        icon: ACTION_ICON.dismiss,
        label: sender ? QUEUED_ACTION.cancelNote : QUEUED_ACTION.cancel,
        kind: 'ghost',
        onClick: () => this.takeOut(id),
      })}</span
    >`;
  }

  override render(): TemplateResult {
    const messages = this.run.queuedFollowUps;
    return html`
      <wa-details
        class="panel-collapsible"
        summary=${queuedMessagesTitle(messages.length)}
        open
      >
        <ol class="queued-messages" aria-label="Queued messages">
          ${repeat(
            messages,
            ({ followUpId }) => followUpId,
            (message) => {
              const facts = queuedMessageFacts(message);
              return html`<li class="queued-message">
                ${this.renderLine(message)}
                ${message.removable ? this.renderActions(message) : nothing}
                ${
                  facts
                    ? html`<span class="queued-message-facts">${facts}</span>`
                    : nothing
                }
              </li>`;
            },
          )}
        </ol>
      </wa-details>
    `;
  }
}
