/**
 * `<model-picker>`: the composer's model choice. Its chip names the model and its reasoning
 * level; its panel searches the host's models and sets the level. It owns
 * no selection: every pick goes out as `model-pick` with the model string
 * to run (`provider/id[@effort][+mode]`), and a level is also remembered for its
 * model (`setReasoningLevel`), so returning to a model returns to its level.
 */

// Third-party imports
import {
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/popover/popover.js';

// Local imports
import { modelRefOf } from '@texra-ai/llm';
import {
  getModelLabel,
  isModelOptionAvailable,
} from '@texra-ai/worldline/schemas';
import {
  effectiveReasoningPick,
  persistentHint,
  modelChipFacts,
  modelChoiceAt,
  REASONING_PICK_LABELS,
  reasoningPicks,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type {
  AgentModelOption,
  ModelOptionData,
} from '@texra/shared/pickerOptions';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { TexraElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { renderEmptyMessage } from '@ui/wa/emptyState';
import { popoverPanelStyles } from '@ui/styles/popoverPanelStyles';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { handleFilterListKey } from '@ui/wa/keyActivation';
import { matchesQuery } from '@ui/wa/listInteraction';
import { waIcon } from '@ui/wa/webAwesomeIcons';

/** The DOM id of the shown row at `index`: the search names the active row
 *  by it, so a screen reader hears the row the arrows land on while focus
 *  stays in the search. */
function choiceId(index: number): string {
  return `model-choice-${index}`;
}

/** One row of a model choice: a host row, or the selected model as itself. */
interface ModelChoice {
  readonly value: string;
  readonly label: string;
  readonly disabled: boolean;
  /** The host's row; absent for a model the host does not list. */
  readonly row?: AgentModelOption & Partial<ModelOptionData>;
}

/**
 * The models a choice offers over `selected`: the host's rows, the one
 * `selected` names among them whatever effort it carries. A model the host
 * does not list (a proposal's, say) leads the list as itself.
 */
function modelChoices(
  selected: string,
  rows: readonly (ModelOptionData | AgentModelOption)[],
): { readonly current: ModelChoice; readonly choices: readonly ModelChoice[] } {
  const listed = rows.map((row) => ({
    value: row.value,
    label: row.label,
    disabled: 'availability' in row && !isModelOptionAvailable(row),
    row,
  }));
  const ref = modelRefOf(selected);
  const current = listed.find(
    ({ value, row }) =>
      modelRefOf(value) === ref ||
      row.efforts?.variants?.some((variant) => variant.value === selected),
  );
  if (current !== undefined) return { current, choices: listed };
  const own: ModelChoice = {
    value: selected,
    label: getModelLabel(selected),
    disabled: false,
  };
  return { current: own, choices: [own, ...listed] };
}

/** A composer chip's trigger, shared with the composer's other chips. */
export const chipTriggerStyles = css`
  .chip-trigger {
    flex: none;
    max-width: 100%;
  }
  .chip-trigger::part(label) {
    min-width: 0;
  }
  .chip-trigger::part(base) {
    gap: var(--wa-space-2xs);
    padding-inline: var(--wa-space-xs);
    font-size: var(--font-size-sm);
    border-radius: var(--field-radius);
  }
  .chip-trigger wa-icon {
    flex: none;
    font-size: var(--font-size-sm);
  }
  .chip-trigger::part(caret) {
    flex: none;
  }
  .chip-label {
    display: block;
    max-width: 22ch;
    ${truncateDeclarations}
  }
`;

@customElement('model-picker')
export class ModelPicker extends TexraElement {
  static override styles = [
    TexraElement.styles,
    chipTriggerStyles,
    popoverPanelStyles,
    css`
      :host {
        --popover-panel-width: 20rem;
        display: inline-flex;
        min-width: 0;
      }
      .chip-effort {
        color: var(--color-text-secondary);
      }
      .popover-panel {
        display: flex;
        flex-direction: column;
        max-height: min(24rem, 70vh);
      }
      .search {
        color: var(--color-text-secondary);
      }
      .search input {
        flex: 1;
        min-width: 0;
        border: 0;
        outline: none;
        background: transparent;
        color: var(--wa-color-text-normal);
        font: inherit;
        font-size: var(--font-size);
      }
      .rows {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: var(--wa-space-2xs);
        scrollbar-width: thin;
      }
      .choice {
        display: flex;
        align-items: center;
        gap: var(--wa-space-xs);
        width: 100%;
        min-height: var(--row-height);
        padding: 0 var(--wa-space-xs);
        ${buttonResetDeclarations}
        border-radius: var(--field-radius);
        color: var(--wa-color-text-normal);
        text-align: start;
      }
      .choice.is-active {
        background: var(--surface-hover);
      }
      .choice:disabled {
        color: var(--color-text-secondary);
        cursor: not-allowed;
      }
      .choice-maker {
        flex: none;
        width: 1em;
        ${captionDeclarations}
      }
      .choice-text {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        min-width: 0;
      }
      .choice-name {
        ${truncateDeclarations}
      }
      /* Why a model cannot be chosen, under its name: a disabled row shows
         no hover hint to a keyboard or a touch screen. */
      .choice-reason {
        ${captionDeclarations}
      }
      .choice-check {
        flex: none;
        color: var(--color-text-secondary);
      }
      .foot {
        display: flex;
        align-items: center;
        gap: var(--wa-space-xs);
        padding: var(--wa-space-2xs);
        border-block-start: var(--border-thin) solid var(--color-border);
      }
      .levels {
        display: flex;
        flex-wrap: wrap;
        gap: var(--wa-space-3xs);
      }
      .level {
        padding: var(--wa-space-3xs) var(--wa-space-xs);
        ${buttonResetDeclarations}
        border-radius: var(--field-radius);
        color: var(--color-text-secondary);
      }
      .level:hover {
        background: var(--surface-hover);
      }
      .level[aria-checked='true'] {
        background: var(--wa-color-surface-raised);
        color: var(--wa-color-text-normal);
        font-weight: var(--font-weight-medium);
      }
    `,
  ];

  /** The host's model rows. */
  @property({ attribute: false }) options: readonly ModelOptionData[] = [];
  @property({ attribute: false }) agent?: HostSnapshot['agents'][number];
  /** The model in effect: the launch's, or the run's. */
  @property({ attribute: false }) selected = '';
  @state() private searchText = '';
  /** The row the arrow keys are on, an index into the filtered rows. */
  @state() private active = 0;

  @query('wa-popover') private panel?: HTMLElement & {
    hide(): Promise<void>;
  };
  @query('.search input') private search?: HTMLInputElement;

  private filtered(choices: readonly ModelChoice[]): readonly ModelChoice[] {
    const query = this.searchText.trim();
    return choices.filter((choice) =>
      matchesQuery(
        // Model names and ids are ASCII: fold them without the locale, so
        // a Turkish locale's dotless i does not hide "OpenAI" from "openai".
        `${choice.label} ${choice.value} ${choice.row?.provider ?? ''}`.toLowerCase(),
        query,
      ),
    );
  }

  /** Another model, at the level remembered for it (its row's), or its
   *  default. */
  private pick(choice: ModelChoice, current: ModelChoice): void {
    if (choice.disabled) return;
    if (choice !== current)
      this.dispatchEvent(
        new CustomEvent<string>('model-pick', { detail: choice.value }),
      );
    void this.panel?.hide();
  }

  /** The selected model at `level`: this task takes it now, even mid-run,
   *  and the model remembers an effort level for the next one. */
  private setLevel(current: ModelChoice, level: ReasoningPick): void {
    const ref = modelRefOf(current.value);
    const variant = current.row?.efforts?.variants?.find(
      (item) => item.level === level,
    );
    this.dispatchEvent(
      new CustomEvent<string>('model-pick', {
        detail: variant?.value ?? modelChoiceAt(ref, level, this.selected),
      }),
    );
    if (this.agent || level === 'persistent') return;
    this.dispatchEvent(
      SessionUiEvents.host({ kind: 'setReasoningLevel', model: ref, level }),
    );
  }

  protected override updated(changed: PropertyValues<this>): void {
    if (
      changed.has('agent') &&
      this.agent &&
      changed.get('agent')?.offerId !== this.agent.offerId &&
      !this.agent.models &&
      !this.agent.error
    ) {
      this.dispatchEvent(
        SessionUiEvents.host({
          kind: 'agentModels',
          offerId: this.agent.offerId,
        }),
      );
    }
    this.renderRoot
      .querySelector('.choice.is-active')
      ?.scrollIntoView({ block: 'nearest' });
  }

  private renderChoice(
    choice: ModelChoice,
    index: number,
    current: ModelChoice,
  ): TemplateResult {
    const chosen = choice === current;
    const reason = choice.row?.unavailableReason;
    const mark = makerIcon(
      choice.row?.provider ?? choice.value.split('/')[0] ?? '',
    );
    return html`<button
      id=${choiceId(index)}
      type="button"
      role="option"
      class=${classMap({ choice: true, 'is-active': index === this.active })}
      aria-selected=${chosen}
      ?disabled=${choice.disabled}
      @pointermove=${() => {
        this.active = index;
      }}
      @click=${() => this.pick(choice, current)}
    >
      ${mark ? waIcon(mark, { className: 'choice-maker' }) : nothing}
      <span class="choice-text">
        <span class="choice-name">${choice.label}</span>
        ${
          reason === undefined
            ? nothing
            : html`<span class="choice-reason">${reason}</span>`
        }
      </span>
      ${chosen ? waIcon('check', { className: 'choice-check' }) : nothing}
    </button>`;
  }

  /** The selected model's levels, where its route offers a choice. */
  private renderLevels(
    current: ModelChoice,
    sent: ReasoningPick | undefined,
  ): TemplateResult | typeof nothing {
    const efforts = current.row?.efforts;
    if (efforts === undefined) return nothing;
    return html`<div class="foot">
      <div class="levels" role="radiogroup" aria-label="Reasoning level">
        ${reasoningPicks(efforts).map(
          (pick) =>
            html`<button
              type="button"
              role="radio"
              class="level"
              aria-checked=${pick === sent}
              title=${
                pick === 'persistent' ? persistentHint(current.row) : nothing
              }
              @click=${() => this.setLevel(current, pick)}
            >
              ${REASONING_PICK_LABELS[pick]}
            </button>`,
        )}
      </div>
    </div>`;
  }

  override render(): TemplateResult {
    const { current, choices } = modelChoices(
      this.selected,
      this.agent ? (this.agent.models ?? []) : this.options,
    );
    const shown = this.filtered(choices);
    const sent = effectiveReasoningPick(this.selected, current.row?.efforts);
    const chip = modelChipFacts(this.selected, current.row);
    return html`
      ${renderLabeledActionButton({
        id: 'composer-model',
        kind: 'ghost',
        className: 'chip-trigger is-compact',
        // prettier-ignore
        text: html`<span class="chip-label">${chip.label}${chip.effort === undefined ? nothing : html` <span class="chip-effort">${chip.effort}</span>`}${chip.mode === undefined ? nothing : html` <span class="chip-effort">${chip.mode}</span>`}</span>`,
        label: `Model: ${chip.label}`,
        tooltip: 'Model',
        caret: true,
      })}
      <wa-popover
        for="composer-model"
        placement="top-start"
        distance="6"
        without-arrow
        @wa-show=${() => {
          if (this.agent?.error)
            this.dispatchEvent(
              SessionUiEvents.host({
                kind: 'agentModels',
                offerId: this.agent.offerId,
              }),
            );
          // The arrow keys start from the model in effect.
          this.active = Math.max(0, choices.indexOf(current));
        }}
        @wa-after-show=${() => this.search?.focus()}
        @wa-after-hide=${() => {
          this.searchText = '';
          this.active = 0;
        }}
      >
        <div class="popover-panel">
          <label class="search popover-panel-head">
            ${waIcon(ACTION_ICON.search)}
            <input
              type="text"
              placeholder="Search models"
              aria-label="Search models"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls="model-choices"
              aria-activedescendant=${
                shown.length > 0 ? choiceId(this.active) : nothing
              }
              autocomplete="off"
              spellcheck="false"
              .value=${this.searchText}
              @input=${(event: InputEvent) => {
                if (!(event.target instanceof HTMLInputElement)) return;
                this.searchText = event.target.value;
                this.active = 0;
              }}
              @keydown=${(event: KeyboardEvent) =>
                handleFilterListKey(event, {
                  active: this.active,
                  count: shown.length,
                  commit: () => {
                    const choice = shown.at(this.active);
                    if (choice !== undefined) this.pick(choice, current);
                  },
                  moveTo: (index) => {
                    this.active = index;
                  },
                })}
            />
          </label>
          <div
            id="model-choices"
            class="rows"
            role="listbox"
            aria-label="Models"
          >
            ${
              this.agent && !this.agent.models
                ? renderEmptyMessage(this.agent.error ?? 'Loading models…')
                : shown.length === 0
                  ? renderEmptyMessage('No model matches.')
                  : repeat(
                      shown,
                      (choice) => choice.value,
                      (choice, index) =>
                        this.renderChoice(choice, index, current),
                    )
            }
          </div>
          ${this.renderLevels(current, sent)}
        </div>
      </wa-popover>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'model-picker': ModelPicker;
  }
}
