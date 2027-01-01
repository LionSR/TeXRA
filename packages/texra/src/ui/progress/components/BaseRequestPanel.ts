/**
 * The one request card every pending request renders as: a one-sentence ask,
 * the evidence the decision needs, and the same action row on every kind.
 *
 *   primary (y)  ·  kind-specific secondaries  ·  Reject / Skip (n)
 *   ·  Add a note…
 *
 * The negative answers in one click; "Add a note…" opens an optional note
 * that rides on the same decision. Esc only closes that note: it never
 * answers a request.
 */

// Third-party imports
import {
  css,
  html,
  nothing,
  type CSSResult,
  type CSSResultGroup,
  type TemplateResult,
} from 'lit';
import { property, query } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';

import WaTextarea from '@awesome.me/webawesome/dist/components/textarea/textarea.js';

// Local imports - shared schemas
import {
  declineDecision,
  REQUEST_ACTIONS,
  type SurfaceDecision,
} from '@texra/shared/session/surfaceDecision';
import type { RequestDraft } from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import type { IconName } from '@ui/wa/iconNames';
import { isSendChord } from '@ui/wa/keyActivation';
import { TexraElement } from '@ui/litBase';
import { requestCardStyles } from './BaseRequestPanel.styles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import type {
  PendingRequest,
  RequestPayload,
} from '@texra-ai/worldline/schemas';
import {
  declineNotePrompt,
  requestDeclineLabel,
  requestPrimaryLabel,
} from '@ui/copy/requestCards';

/** Card chrome shared by every panel; a panel appends its own rules. */
const requestCardHostStyles: CSSResult = css`
  :host {
    display: block;
  }
`;

export abstract class BaseRequestPanel<
  K extends RequestPayload['kind'] = RequestPayload['kind'],
> extends TexraElement {
  static override styles: CSSResultGroup = [
    TexraElement.styles,
    requestCardStyles,
    requestCardHostStyles,
  ];

  /** The pending request, as the view holds it. */
  @property({ attribute: false }) request!: PendingRequest & {
    readonly payload: Extract<RequestPayload, { kind: K }>;
  };

  /** What the request asks. */
  protected get permission(): Extract<RequestPayload, { kind: K }> {
    return this.request.payload;
  }

  /** This card's unsent answer, held across run switches by the surface. */
  @property({ attribute: false }) draft: RequestDraft = {};

  /** Store the card's draft; an empty one is none. */
  protected writeDraft(draft: RequestDraft): void {
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'requestDraft',
        key: this.request.requestId,
        draft: Object.keys(draft).length === 0 ? null : draft,
      }),
    );
  }

  /** Whether the optional note for the decline is open. */
  private get noteOpen(): boolean {
    return this.draft.note !== undefined;
  }

  @query('[data-note-input]')
  private noteInput?: HTMLElementTagNameMap['wa-textarea'];

  // ---------------------------------------------------------------------------
  // What a card declares
  // ---------------------------------------------------------------------------

  /** The one sentence at the top: what the agent wants, object named. */
  protected abstract renderAsk(): TemplateResult | string;

  protected get primaryIcon(): IconName {
    return 'check';
  }

  /** Do the primary action (bound to y and the primary button): the
   *  kind's `y` answer, unless the card builds its answer from a form. */
  protected submitPrimary(): void {
    const actions = REQUEST_ACTIONS[this.permission.kind];
    if ('y' in actions) this.emitAction(actions.y);
  }

  /** Kind-specific keys (`d`, `e`). */
  protected handleExtraKey(_key: string): boolean {
    return false;
  }

  // ---------------------------------------------------------------------------
  // Decisions
  // ---------------------------------------------------------------------------

  /** Send a decision. The draft stays until the runtime accepts it
   *  (`applyRuntimeAnswer`), so a send that fails can be sent again. */
  protected emitAction(decision: SurfaceDecision): void {
    const { request } = this;
    const { runId, requestId } = request;
    switch (decision.action) {
      case 'openDiff':
      case 'showLatexdiff':
      case 'previewProposed':
        this.dispatchEvent(
          SessionUiEvents.host({
            kind: 'toolEdit',
            requestId,
            action: decision.action,
          }),
        );
        return;
    }
    // A window can edit the proposal. The host reads the final contents
    // and forwards the same approval with that edit.
    if (request.payload.kind === 'toolEdit' && decision.action === 'approve')
      this.dispatchEvent(
        SessionUiEvents.host({
          kind: 'toolEdit',
          requestId,
          action: 'approve',
        }),
      );
    else
      this.dispatchEvent(
        SessionUiEvents.runtime({
          kind: 'request.decide',
          runId,
          requestId,
          decision,
        }),
      );
  }

  private sendDecline(): void {
    const feedback = this.draft.note?.trim() || undefined;
    this.emitAction(declineDecision(this.permission.kind, feedback));
  }

  /** Handle a keyboard shortcut routed from the container. True if handled. */
  handleKeyboardShortcut(key: string): boolean {
    switch (key) {
      case 'y':
        this.submitPrimary();
        return true;
      case 'n':
        this.sendDecline();
        return true;
      case 'escape':
        if (!this.noteOpen) return false;
        this.closeNote();
        return true;
      default:
        return this.handleExtraKey(key);
    }
  }

  // ---------------------------------------------------------------------------
  // The note
  // ---------------------------------------------------------------------------

  /** Set when the person opens the note: the field takes focus once the
   *  surface's draft has opened it here. */
  private focusNote = false;

  private openNote(): void {
    this.focusNote = true;
    this.writeDraft({ ...this.draft, note: '' });
  }

  protected override updated(): void {
    const note = this.noteInput;
    if (this.focusNote && note) {
      this.focusNote = false;
      void note.updateComplete.then(() => note.focus());
    }
  }

  private closeNote(): void {
    const { note: _closed, ...rest } = this.draft;
    this.writeDraft(rest);
    void this.updateComplete.then(() =>
      this.renderRoot
        .querySelector<HTMLElement>('wa-button[data-action="decline"]')
        ?.focus(),
    );
  }

  private handleNoteKeydown(event: KeyboardEvent): void {
    // The container ignores keys typed into a text field, so the field
    // handles its own two: Esc closes the note, Ctrl/Cmd+Enter sends it.
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeNote();
    } else if (isSendChord(event)) {
      event.preventDefault();
      this.sendDecline();
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  /**
   * The card: ask, details, one action row, and the note when open.
   * `secondary` holds the kind's own actions, which leave the request
   * pending unless their label says otherwise.
   */
  protected renderCard(
    details: TemplateResult | typeof nothing,
    secondary: TemplateResult | typeof nothing = nothing,
  ): TemplateResult {
    return html`
      <div class="request-card">
        <h3 class="request-card__ask">${this.renderAsk()}</h3>
        ${
          details === nothing
            ? nothing
            : html`<div class="request-card__details">${details}</div>`
        }
        <div class="request-card__actions">
          ${this.renderPrimary()} ${secondary} ${this.renderDecline()}
        </div>
        ${this.renderNote()}
      </div>
    `;
  }

  private renderPrimary(): TemplateResult {
    // A native title, not a wa-tooltip: a new card focuses this button, and
    // a focus-shown tooltip would cover the evidence above it.
    return renderLabeledActionButton({
      icon: this.primaryIcon,
      text: requestPrimaryLabel(this.permission.kind),
      shortcut: 'y',
      action: 'primary',
      onClick: () => this.submitPrimary(),
      kind: 'primary',
    });
  }

  private renderDecline(): TemplateResult {
    const label = requestDeclineLabel(this.permission.kind);
    return html`
      ${renderLabeledActionButton({
        icon: 'xmark',
        text: label,
        shortcut: 'n',
        action: 'decline',
        onClick: () => this.sendDecline(),
      })}
      ${
        !this.noteOpen
          ? renderLabeledActionButton({
              text: 'Add a note…',
              kind: 'link',
              action: 'note',
              onClick: () => this.openNote(),
            })
          : nothing
      }
    `;
  }

  private renderNote(): TemplateResult | typeof nothing {
    if (!this.noteOpen) return nothing;
    const label = requestDeclineLabel(this.permission.kind);
    return html`
      <wa-textarea
        class="request-card__note"
        name="decline-note"
        label=${declineNotePrompt(this.permission.kind)}
        hint=${`Optional. Sent to the agent when you press ${label}.`}
        rows="2"
        resize="vertical"
        autocomplete="off"
        spellcheck="true"
        data-note-input
        .value=${live(this.draft.note ?? '')}
        @input=${(event: Event) => {
          const field = event.currentTarget;
          if (field instanceof WaTextarea) {
            this.writeDraft({ ...this.draft, note: field.value ?? '' });
          }
        }}
        @keydown=${this.handleNoteKeydown}
      ></wa-textarea>
    `;
  }
}
