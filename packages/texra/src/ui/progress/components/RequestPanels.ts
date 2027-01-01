/**
 * The run's pending requests, one card each, oldest first.
 *
 * A run usually has one pending request, but several can wait at once.
 * Every card answers its own keys: single-character shortcuts
 * (y and n) fire only while focus is inside a card (WCAG 2.1.4), and
 * act on that card. So the shortcuts are reachable, a newly appeared request
 * moves focus to its primary action unless the user is typing elsewhere.
 */

// Third-party imports
import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports - shared schemas
import type { PendingRequest } from '@texra-ai/worldline/schemas';
import type { RequestDraft, Surface } from '@texra/shared/session/surface';
import {
  isTypingKeystroke,
  latinKey,
  textEntryHasFocus,
} from '@ui/wa/keyActivation';

// Local imports - progress view components
import { UserQuestionPanel } from './UserQuestionPanel';
import { getComposedPathElement } from './composedPath';

/** Marks every rendered card so keyboard routing can find it. */
const CARD_MARKER = 'data-request-panel';
const EMPTY_DRAFT: RequestDraft = Object.freeze({});

/** A pending request's identity: its id, a retry's as any other's. */
const requestKey = (request: PendingRequest): string => request.requestId;

@customElement('request-panels')
export class RequestPanels extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-xs);
      margin-block: var(--wa-space-xs);
    }
  `;

  @property({ attribute: false }) requests: readonly PendingRequest[] = [];

  /** Pass each card only its own answer so typing updates one card. */
  @property({ attribute: false }) drafts!: Surface['requestDrafts'];

  /** Pending keys seen after the previous update — drives first-appearance focus. */
  private seenKeys = new Set<string>();

  constructor() {
    super();
    // Keyboard events are composed, so one listener on the host hears every
    // key pressed inside any card's shadow tree, and only those.
    this.addEventListener('keydown', this.handleKeydown);
  }

  override render(): TemplateResult | typeof nothing {
    if (this.requests.length === 0) return nothing;
    return html`${repeat(
      this.requests,
      requestKey,
      (request) =>
        html`<user-question-panel
          data-request-panel
          .request=${request}
          .draft=${this.drafts.get(request.requestId) ?? EMPTY_DRAFT}
        ></user-question-panel>`,
    )}`;
  }

  /** Route a key to the card that holds focus; text fields and choosers
   *  keep their keys. */
  private handleKeydown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingKeystroke(event, document)) return;
    const card = getComposedPathElement(
      event,
      `[${CARD_MARKER}]`,
      UserQuestionPanel,
    );
    if (card?.handleKeyboardShortcut(latinKey(event).toLowerCase())) {
      event.preventDefault();
    }
  };

  /**
   * Move keyboard focus to a newly appeared request's primary action, once
   * per pending key. Never while the user is typing in a text control
   * elsewhere, and never when focus is already inside a card (a second
   * arrival must not yank focus away mid-decision).
   */
  protected override updated(): void {
    const previousKeys = this.seenKeys;
    this.seenKeys = new Set(this.requests.map(requestKey));
    const firstNew = this.requests.find(
      (request) => !previousKeys.has(requestKey(request)),
    );
    if (!firstNew) return;
    const card = [
      ...this.renderRoot.querySelectorAll<UserQuestionPanel>(
        `[${CARD_MARKER}]`,
      ),
    ].find((element) => element.request === firstNew);
    if (!card) return;
    // The card was just connected in this render pass; its first Lit update
    // is a microtask that cannot run until this `updated()` returns.
    void card.updateComplete.then(() => {
      if (textEntryHasFocus(document)) return;
      if (this.matches(':focus-within')) return;
      const target =
        card.shadowRoot?.querySelector<HTMLElement>(
          '[data-action="primary"]',
        ) ?? card;
      if (target === card) card.tabIndex = -1;
      target.focus();
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'request-panels': RequestPanels;
  }
}
