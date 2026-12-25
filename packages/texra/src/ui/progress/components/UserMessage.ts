/**
 * UserMessage component for displaying user input messages.
 *
 * Renders the message as a bubble at the trailing edge, with its time and
 * its copy and fork actions on the line under it.
 */

// Third-party imports
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { guard } from 'lit/directives/guard.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

// Side-effect imports - register WA icon component
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports - shared styles
import '@ui/progress/components/ProjectImage';
import '@ui/wa/CopyButton';
import { designTokens } from '@ui/styles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonStyles,
  focusRingStyles,
  preservedTextDeclarations,
} from '@ui/styles/controlStyles';
import {
  messageHeaderStyles,
  messageMetaStyles,
} from '@ui/styles/messageHeaderStyles';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import type { ConversationOrigin } from '@ui/progress/sessionSurfaces';

// Local imports - formatter helpers
import { renderMarkdownHtml } from '../formatters/markdownRenderer';
import { renderedMarkdownStyles } from '../styles/logStyles';
import { messageTimestamp } from '../formatters/timestampUtils';
import type { StoredMediaSchema } from '@texra-ai/worldline/schemas';
import type { UserRow } from '@texra-ai/worldline/transcript';

/** A user message's "Fork from here": the cut and the message with the
 *  media it attached, which the fork's composer holds. */
export interface ForkFromHere {
  readonly at: number;
  readonly draft: string;
  readonly media: readonly (typeof StoredMediaSchema.Type)[];
}
const FORK_FROM_HERE = 'fork-from-here';

/** A message long enough that the transcript shows its first lines only. */
const isLong = (text: string): boolean =>
  text.length > 600 || text.split('\n', 9).length > 8;

@customElement('user-message')
export class UserMessage extends LitElement {
  static override styles = [
    designTokens,
    buttonStyles,
    messageHeaderStyles,
    messageMetaStyles,
    // The only rendered markdown that does not compose commonViewStyles,
    // so it is also the only one that would not inherit the shared focus ring.
    // A user message can contain \ref{}/\cref{}, which render as focusable
    // .latex-ref spans (role=button, tabindex=0) — they need the ring too.
    focusRingStyles,
    ...renderedMarkdownStyles,
    css`
      :host {
        display: block;
      }

      /* Only a mixed conversation needs to distinguish local input. */
      .user-message {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }

      .user-message-bubble {
        box-sizing: border-box;
        min-width: 0;
        max-width: 80%;
        padding: var(--panel-padding-block) var(--panel-padding-inline);
        border: var(--border-thin) solid transparent;
        border-radius: var(--panel-radius);
        background: var(--control-fill);
      }

      .message-source {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        margin-block-end: var(--wa-space-3xs);
        ${detailTextDeclarations}
      }

      .message-source wa-button::part(base) {
        font-size: inherit;
        color: inherit;
        min-height: 0;
        height: auto;
        padding: 0;
      }

      .message-source wa-button:hover::part(base) {
        color: var(--wa-color-text-normal);
      }

      /* Off while the conversation it sits in cannot fork now: the
         conversation sets the property, which crosses shadow roots. */
      .user-message-fork {
        display: var(--texra-fork-from-here, inline-flex);
      }

      .user-message-media {
        display: flex;
        flex-wrap: wrap;
        gap: var(--wa-space-xs);
        margin-bottom: var(--wa-space-xs);
      }

      .user-message-media project-image {
        display: block;
      }

      .user-message-media img {
        display: block;
        width: auto;
        height: 3lh;
        max-width: min(240px, 100%);
        object-fit: cover;
        border-radius: var(--control-radius);
        cursor: pointer;
      }

      .user-message-content {
        max-width: var(--text-measure);
        color: var(--wa-color-text-normal);
        ${preservedTextDeclarations}
        unicode-bidi: plaintext;
        line-height: var(--line-height-reading);
        font-size: var(--font-size-reading);
      }

      /* A long message shows its first lines, fading out, until opened. */
      .user-message-content.is-folded {
        max-height: 11lh;
        overflow: hidden;
        mask-image: linear-gradient(to bottom, #000 calc(100% - 2lh), #0000);
      }

      /* A script's delivery is a document, not a line of chat: full width. */
      .user-message--structured-delivery > .user-message-bubble {
        width: 100%;
        max-width: none;
      }

      .user-message--structured-delivery .user-message-content {
        max-width: none;
        max-height: min(45vh, 520px);
        overflow: auto;
        font-size: var(--font-size);
        line-height: var(--line-height-normal);
        white-space: normal;
      }

      /* Host contrast colors keep the bubble visible in both
         high-contrast themes. */
      :host-context(.vscode-high-contrast) .user-message-bubble,
      :host-context(.vscode-high-contrast-light) .user-message-bubble {
        background-color: var(--wa-color-surface-default);
        border-color: var(--vscode-contrastBorder, var(--color-border));
      }
    `,
  ];

  /** The message's row: its text and time, the media it attached, where
   *  "Fork from here" cuts (none offers no fork; the conversation that owns
   *  the row turns the event into its run's fork), and a script delivery's
   *  facts, whose text is the delivery's summary and renders as Markdown. */
  @property({ attribute: false }) row!: UserRow;
  @property({ attribute: false }) origin?: ConversationOrigin;

  /** Whether a long message shows all of its text. */
  @state() private expanded = false;

  private forkFromHere(): void {
    const { forkAt, text, media } = this.row;
    if (forkAt === undefined) return;
    this.dispatchEvent(
      new CustomEvent<ForkFromHere>(FORK_FROM_HERE, {
        detail: { at: forkAt, draft: text.full, media },
        bubbles: true,
        composed: true,
      }),
    );
  }

  override render(): TemplateResult {
    const { row } = this;
    const text = row.text.full;
    const isStructuredDelivery = row.scriptDelivery === true;
    const images = row.media.filter((media) =>
      media.mimeType.startsWith('image/'),
    );

    const folds = !isStructuredDelivery && isLong(text);
    const folded = folds && !this.expanded;
    const { source } = row;
    const { origin } = this;
    const location = source && `${source.service} ${source.place}`;
    const attribution =
      origin && source !== null
        ? renderLabeledActionButton({
            id: 'message-source',
            icon: origin.icon,
            text: location ?? `${origin.label} thread`,
            kind: 'ghost',
            label: source?.url
              ? `Open your message in ${origin.description}`
              : `Open the thread in ${origin.description}`,
            tooltip: source?.url
              ? `Open this message in ${origin.description}`
              : `Open this conversation in ${origin.description}`,
            onClick: () => origin.open(source?.url),
          })
        : source
          ? html`${waIcon(source.service === 'Slack' ? 'brand-slack' : 'comment')}
            ${location}`
          : origin
            ? html`${waIcon('circle-user')} You · TeXRA`
            : nothing;

    return html`
      <div
        class=${classMap({
          'user-message': true,
          'user-message--structured-delivery': isStructuredDelivery,
        })}
      >
        ${attribution === nothing ? nothing : html`<div class="message-source">${attribution}</div>`}
        <div class="user-message-bubble" role="group" aria-label="User message">
          ${
            images.length
              ? html`<div class="user-message-media">
                  ${images.map(
                    (media) =>
                      html`<project-image .media=${media}></project-image>`,
                  )}
                </div>`
              : nothing
          }
          ${
            isStructuredDelivery
              ? html`<div
                  class="user-message-content markdown-content"
                  tabindex="0"
                  aria-label="User message details"
                >
                  ${
                    // renderMarkdownHtml uses MarkdownIt with html:false
                    // and escapes restored LaTeX reference labels.
                    guard([text], () => unsafeHTML(renderMarkdownHtml(text)))
                  }
                </div>`
              : html`<div
                  class=${classMap({
                    'user-message-content': true,
                    'is-folded': folded,
                  })}
                  .textContent=${text}
                ></div>`
          }
          ${
            folds
              ? renderLabeledActionButton({
                  text: folded ? 'Show full message' : 'Show less',
                  kind: 'link',
                  onClick: () => {
                    this.expanded = !this.expanded;
                  },
                })
              : nothing
          }
        </div>
        <div class="message-meta">
          ${messageTimestamp(row.timestamp)}
          <copy-button .text=${text} .label=${'Copy message'}></copy-button>
          ${
            row.forkAt !== undefined && !isStructuredDelivery
              ? renderIconActionButton({
                  id: 'user-message-fork-button',
                  icon: ACTION_ICON.fork,
                  label: TASK_ACTIONS.forkFromHere,
                  className: 'user-message-fork',
                  onClick: () => this.forkFromHere(),
                })
              : nothing
          }
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'user-message': UserMessage;
  }
}
