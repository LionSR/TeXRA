/**
 * The card a run's questions render as: how many there are, the questions,
 * and one action row.
 *
 *   Submit (y)  ·  Skip (n)  ·  Add a note…
 *
 * Skip answers in one click; "Add a note…" opens an optional note that rides
 * on it. Esc only closes that note: it never answers.
 */

// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register Web Awesome components
import WaCheckbox from '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import '@awesome.me/webawesome/dist/components/radio/radio.js';
import WaRadioGroup from '@awesome.me/webawesome/dist/components/radio-group/radio-group.js';
import WaTextarea from '@awesome.me/webawesome/dist/components/textarea/textarea.js';

// Local imports - session
import type { RequestDraft } from '@texra/shared/session/surface';
import {
  userQuestionDecision,
  type UserQuestionEntry,
} from '@texra/shared/session/userQuestionAnswer';
import type {
  PendingRequest,
  RequestDecision,
  UserQuestionPrompt,
} from '@texra-ai/worldline/schemas';

// Local imports - UI
import { QUESTION_CARD } from '@ui/copy/requestCards';
import { TexraElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { isSendChord } from '@ui/wa/keyActivation';

// Local imports - styles
import { requestCardStyles } from './requestCard.styles';
import { userQuestionPanelStyles } from './UserQuestionPanel.styles';

@customElement('user-question-panel')
export class UserQuestionPanel extends TexraElement {
  static override styles = [
    TexraElement.styles,
    requestCardStyles,
    css`
      :host {
        display: block;
      }
    `,
    userQuestionPanelStyles,
  ];

  /** The questions, as the view holds them. */
  @property({ attribute: false }) request!: PendingRequest;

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

  /** The card keeps answers in the same order as the questions. */
  private answerAt(index: number): UserQuestionEntry {
    return this.draft.answers?.[index] ?? { selected: [], text: '' };
  }

  /** Change question `index`'s answer in the draft. */
  private editAnswer(index: number, patch: Partial<UserQuestionEntry>): void {
    const { questions } = this.request;
    const answers = questions.map((_question, at) => {
      const answer = this.answerAt(at);
      return at === index ? { ...answer, ...patch } : answer;
    });
    this.writeDraft({ ...this.draft, answers });
  }

  override render(): TemplateResult {
    const { questions, context } = this.request;
    const canSubmit = this.decision().action === 'submit';
    return html`
      <div class="request-card">
        <h3 class="request-card__ask">
          ${QUESTION_CARD.ask(questions.length)}
        </h3>
        <div class="request-card__details">
          ${
            context
              ? html`<div class="request-card__context">${context}</div>`
              : nothing
          }
          <div class="user-question-request__questions">
            ${questions.map((question, index) =>
              this.renderQuestion(question, index),
            )}
          </div>
          <p class="user-question-request__answer-requirement" role="status">
            ${canSubmit ? '' : 'Answer at least one question to continue.'}
          </p>
        </div>
        ${this.renderActions()} ${this.renderNote()}
      </div>
    `;
  }

  private renderActions(): TemplateResult {
    return html`
      <div class="request-card__actions">
        ${renderLabeledActionButton({
          // A native title, not a wa-tooltip: a new card focuses this button,
          // and a focus-shown tooltip would cover the questions above it.
          icon: 'check',
          text: QUESTION_CARD.submit,
          shortcut: 'y',
          action: 'primary',
          onClick: () => this.submit(),
          kind: 'primary',
        })}
        ${renderLabeledActionButton({
          icon: 'xmark',
          text: QUESTION_CARD.skip,
          shortcut: 'n',
          action: 'decline',
          onClick: () => this.skip(),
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
      </div>
    `;
  }

  private renderQuestion(
    question: UserQuestionPrompt,
    index: number,
  ): TemplateResult {
    const current = this.answerAt(index).selected;

    return html`
      <fieldset class="user-question-request__question">
        <legend class="user-question-request__heading">
          <span class="user-question-request__heading-content">
            ${
              question.header
                ? html`<span class="user-question-request__header">
                    ${question.header}
                  </span>`
                : nothing
            }
            <span>${question.question}</span>
          </span>
        </legend>
        <div class="user-question-request__options">
          ${
            question.multiSelect
              ? repeat(
                  question.options,
                  (option) => option.label,
                  (option) => this.renderCheckboxOption(index, option, current),
                )
              : html`
                  <wa-radio-group
                    label="Choose one answer"
                    .value=${
                      this.answerAt(index).text.trim() ? '' : (current[0] ?? '')
                    }
                    @change=${(event: Event) =>
                      this.updateSingleSelection(index, event)}
                  >
                    ${repeat(
                      question.options,
                      (option) => option.label,
                      (option) => this.renderRadioOption(option),
                    )}
                  </wa-radio-group>
                `
          }
        </div>
        ${
          question.allowFreeText
            ? html`<wa-textarea
                class="user-question-request__free-text"
                label="Another answer"
                hint=${
                  question.multiSelect
                    ? 'Adds to the selected options.'
                    : 'Replaces the selected option.'
                }
                rows="2"
                resize="vertical"
                autocomplete="off"
                spellcheck
                .value=${live(this.answerAt(index).text)}
                @input=${(event: Event) => this.updateFreeText(index, event)}
              ></wa-textarea>`
            : nothing
        }
      </fieldset>
    `;
  }

  private renderOptionLabel(
    option: UserQuestionPrompt['options'][number],
  ): TemplateResult {
    return html`
      <strong>${option.label}</strong>
      ${
        option.description
          ? html`<small>${option.description}</small>`
          : nothing
      }
    `;
  }

  private renderCheckboxOption(
    index: number,
    option: UserQuestionPrompt['options'][number],
    current: readonly string[],
  ): TemplateResult {
    return html`
      <wa-checkbox
        class="user-question-request__option"
        ?checked=${current.includes(option.label)}
        @change=${(event: Event) =>
          this.updateSelection(index, option.label, event)}
      >
        ${this.renderOptionLabel(option)}
      </wa-checkbox>
    `;
  }

  private renderRadioOption(
    option: UserQuestionPrompt['options'][number],
  ): TemplateResult {
    return html`
      <wa-radio class="user-question-request__option" value=${option.label}>
        ${this.renderOptionLabel(option)}
      </wa-radio>
    `;
  }

  private updateSelection(index: number, label: string, event: Event): void {
    if (!(event.target instanceof WaCheckbox)) return;
    const { checked } = event.target;
    const current = this.answerAt(index).selected;
    this.editAnswer(index, {
      selected: checked
        ? [...current, label]
        : current.filter((item) => item !== label),
    });
  }

  private updateSingleSelection(index: number, event: Event): void {
    if (!(event.target instanceof WaRadioGroup)) return;
    // Each radio's value is its option label, a string.
    const { value } = event.target;
    const label = typeof value === 'string' ? value : '';
    // Picking an option replaces a typed single answer.
    this.editAnswer(index, {
      selected: label ? [label] : [],
      ...(label && { text: '' }),
    });
  }

  private updateFreeText(index: number, event: Event): void {
    if (!(event.currentTarget instanceof WaTextarea)) return;
    this.editAnswer(index, { text: event.currentTarget.value ?? '' });
  }

  private decision(): RequestDecision {
    return userQuestionDecision(
      this.request.questions,
      this.draft.answers ?? [],
    );
  }

  /** Send a decision. The draft stays until the runtime accepts it
   *  (`applyRuntimeAnswer`), so a send that fails can be sent again. */
  private decide(decision: RequestDecision): void {
    const { runId, requestId } = this.request;
    this.dispatchEvent(
      SessionUiEvents.runtime({
        kind: 'request.decide',
        runId,
        requestId,
        decision,
      }),
    );
  }

  private submit(): void {
    const decision = this.decision();
    if (decision.action !== 'submit') {
      this.renderRoot
        .querySelector<HTMLElement>('wa-radio-group, wa-checkbox, wa-textarea')
        ?.focus();
      return;
    }
    this.decide(decision);
  }

  private skip(): void {
    this.decide({
      action: 'skip',
      feedback: this.draft.note?.trim() || undefined,
    });
  }

  /** Handle a keyboard shortcut routed from the container. True if handled. */
  handleKeyboardShortcut(key: string): boolean {
    switch (key) {
      case 'y':
        this.submit();
        return true;
      case 'n':
        this.skip();
        return true;
      case 'escape':
        if (!this.noteOpen) return false;
        this.closeNote();
        return true;
      default:
        return false;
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
      this.skip();
    }
  }

  private renderNote(): TemplateResult | typeof nothing {
    if (!this.noteOpen) return nothing;
    return html`
      <wa-textarea
        class="request-card__note"
        name="decline-note"
        label=${QUESTION_CARD.notePrompt}
        hint=${`Optional. Sent to the agent when you press ${QUESTION_CARD.skip}.`}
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

declare global {
  interface HTMLElementTagNameMap {
    'user-question-panel': UserQuestionPanel;
  }
}
