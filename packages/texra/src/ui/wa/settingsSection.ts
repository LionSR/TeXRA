// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { live } from 'lit/directives/live.js';

// Web Awesome switch, radio group + input (the rows render them; the input
// and the group are checked by class)
import '@awesome.me/webawesome/dist/components/radio/radio.js';
import '@awesome.me/webawesome/dist/components/switch/switch.js';
import WaInput from '@awesome.me/webawesome/dist/components/input/input.js';
import WaRadioGroup from '@awesome.me/webawesome/dist/components/radio-group/radio-group.js';

// Local imports - utils
import type { IconName } from '@ui/wa/iconNames';

// Local imports - Web Awesome
import { waIcon } from './webAwesomeIcons';

interface SettingsSectionHeadingOptions {
  readonly title: string;
  readonly description?: string | TemplateResult;
  readonly icon: IconName;
  readonly actions?: TemplateResult | typeof nothing;
  readonly id?: string;
}

/** Renders the one heading hierarchy shared by every Settings page section. */
export function renderSettingsSectionHeading(
  options: SettingsSectionHeadingOptions,
): TemplateResult {
  return html`
    <header class="settings-section-heading">
      <div class="settings-section-heading-row">
        ${waIcon(options.icon, { className: 'settings-section-heading-icon' })}
        <h2 id=${options.id ?? nothing} class="settings-section-heading-title">
          ${options.title}
        </h2>
        ${
          options.actions
            ? html`<div class="settings-section-heading-actions">
                ${options.actions}
              </div>`
            : nothing
        }
      </div>
      ${
        options.description
          ? html`<p class="settings-section-heading-description">
              ${options.description}
            </p>`
          : nothing
      }
    </header>
  `;
}

interface DisclosureToggleOptions {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  /** What the toggle shows after its chevron. */
  readonly content: TemplateResult;
  readonly label?: string;
  readonly title?: string;
}

/** The toggle row of a settings disclosure (`.settings-disclosure`): a plain
 *  button whose chevron turns while its section is open. */
export function renderDisclosureToggle(
  options: DisclosureToggleOptions,
): TemplateResult {
  return html`
    <wa-button
      class="settings-disclosure-toggle"
      appearance="plain"
      size="s"
      aria-expanded=${String(options.expanded)}
      aria-label=${options.label ?? nothing}
      title=${options.title ?? nothing}
      @click=${options.onToggle}
    >
      ${waIcon('chevron-right', { className: 'disclosure-chevron' })}
      ${options.content}
    </wa-button>
  `;
}

interface SettingsToggleRowOptions {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (event: Event) => void;
}

/** Stable per-row id derived from the label, so the `for`/`id` pair does not
 *  churn across re-renders the way a counter would. Labels are unique within a
 *  settings page. */
function settingsRowId(
  kind: 'toggle' | 'number' | 'choice',
  label: string,
): string {
  return `settings-${kind}-${label
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')}`;
}

/**
 * The one switch row shared by every Settings page: label/help on the left,
 * the switch in the control slot. A switch is its own state indicator — do
 * not add status icons beside it.
 *
 * The external label activates the form-associated host. Its label does not
 * name WebAwesome's role-bearing input inside the shadow root, so repeat the
 * text in the switch's label slot, visually hidden. A host aria-label alone
 * also leaves that internal input unnamed.
 */
export function renderSettingsToggleRow(
  options: SettingsToggleRowOptions,
): TemplateResult {
  const id = settingsRowId('toggle', options.label);
  return html`
    <div class="settings-row is-toggle">
      <div class="settings-row-text">
        <label class="settings-row-label" for=${id}>${options.label}</label>
        ${
          options.description
            ? html`<span class="settings-row-help"
                >${options.description}</span
              >`
            : nothing
        }
      </div>
      <div class="settings-row-control">
        <wa-switch
          id=${id}
          .checked=${live(options.checked)}
          ?disabled=${options.disabled}
          @change=${options.onChange}
          ><span class="visually-hidden">${options.label}</span></wa-switch
        >
      </div>
    </div>
  `;
}

export interface SettingsNumberRowOptions {
  readonly label: string;
  readonly description: string;
  /** `undefined` shows an empty field with {@link placeholder}. */
  readonly value: number | undefined;
  readonly placeholder?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Optional unit text rendered beside the input. */
  readonly unit?: string;
  /**
   * What a cleared field means when no {@link onClear} takes it. Defaults to
   * `true` (revert to the last committed value). `false` commits 0 through
   * the normal step/clamp math, so a row with a positive `min` commits that
   * minimum: for a setting where 0 is a meaningful value.
   */
  readonly revertOnEmpty?: boolean;
  /** Present when a cleared field resets the setting; it wins over `revertOnEmpty`. */
  readonly onClear?: () => void;
  readonly onChange: (value: number) => void;
  /** The parent's acknowledgement generation: a bump repaints the saved
   *  value over a rejected edit even when the host rebroadcast it unchanged.
   *  Required: without one, a rejected edit would stay painted. */
  readonly ackGeneration: number;
}

/**
 * Shared numeric settings row used by the catalog-bound rows and the
 * subscription section. Cleared input reverts to the last committed value by
 * default; `onClear` resets the setting instead, and `revertOnEmpty: false`
 * commits zero (or the minimum).
 * `onChange` receives the parsed, stepped, and clamped value. The visible label
 * is a real `<label for>` (see the toggle row for the accessibility rationale).
 */
export function renderSettingsNumberRow(
  options: SettingsNumberRowOptions,
): TemplateResult {
  const id = settingsRowId('number', options.label);
  const shown = options.value === undefined ? '' : String(options.value);

  const commit = (input: WaInput, raw: string): void => {
    const parsed = Number(raw);
    if (Number.isNaN(parsed)) {
      input.value = shown;
      return;
    }
    const stepOrigin = options.min ?? 0;
    const stepped =
      options.step === undefined
        ? parsed
        : stepOrigin +
          Math.round((parsed - stepOrigin) / options.step) * options.step;
    const value = Math.max(
      options.min ?? -Infinity,
      Math.min(options.max ?? Infinity, stepped),
    );
    if (value !== parsed) input.value = String(value);
    options.onChange(value);
  };

  const handleChange = (event: Event): void => {
    const input = event.target;
    if (!(input instanceof WaInput)) return;
    const raw = input.value;
    if (typeof raw !== 'string' || raw.trim() === '') {
      // A number input reads empty for unparseable text too; only a field
      // the user emptied clears the setting.
      if (options.onClear && !input.input.validity.badInput) {
        options.onClear();
        return;
      }
      if (options.revertOnEmpty === false) {
        commit(input, '0');
        return;
      }
      // Treat a cleared field as "no change" — `Number('')` would silently
      // coerce to 0/min and overwrite the saved value.
      input.value = shown;
      return;
    }
    commit(input, raw);
  };

  return html`
    <div class="settings-row">
      <div class="settings-row-text">
        <label class="settings-row-label" for=${id}>${options.label}</label>
        <span class="settings-row-help">${options.description}</span>
      </div>
      <div class="settings-row-control">
        <wa-input
          id=${id}
          class="setting-number-input"
          type="number"
          .value=${
            // Only a new value or an acknowledgement repaints the field: any
            // other re-render (a ticker, an unrelated row) would erase digits
            // typed but not yet committed.
            guard([shown, options.ackGeneration], () => live(shown))
          }
          placeholder=${options.placeholder ?? nothing}
          min=${options.min ?? nothing}
          max=${options.max ?? nothing}
          step=${options.step ?? nothing}
          @change=${handleChange}
        ></wa-input>
        ${
          options.unit
            ? html`<span class="setting-unit">${options.unit}</span>`
            : nothing
        }
      </div>
    </div>
  `;
}

interface SettingsChoiceRowOptions<T extends string> {
  readonly label: string;
  /** What the setting decides; the chosen option's description follows it. */
  readonly description?: string;
  readonly value: T;
  readonly choices: readonly {
    readonly value: T;
    readonly label: string;
    readonly description?: string;
  }[];
  readonly onChange: (value: T) => void;
}

/**
 * The row of a Settings page for two to four exclusive options, all visible:
 * label and help on the left, a segmented radio group in the control slot.
 * The help is the setting's description followed by the chosen option's.
 * The group carries the label as well, visually hidden, because Web Awesome
 * names its internal radio group from it.
 */
export function renderSettingsChoiceRow<T extends string>(
  options: SettingsChoiceRowOptions<T>,
): TemplateResult {
  const id = settingsRowId('choice', options.label);
  const chosen = options.choices.find(
    (choice) => choice.value === options.value,
  );
  const help = [options.description, chosen?.description]
    .filter(Boolean)
    .join(' ');
  return html`
    <div class="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-label" aria-hidden="true"
          >${options.label}</span
        >
        ${
          help
            ? html`<span class="settings-row-help" id="${id}-help"
                >${help}</span
              >`
            : nothing
        }
      </div>
      <div class="settings-row-control">
        <wa-radio-group
          id=${id}
          class="settings-choice"
          label=${options.label}
          orientation="horizontal"
          aria-describedby=${help ? `${id}-help` : nothing}
          .value=${live(options.value)}
          @change=${(event: Event) => {
            const group = event.currentTarget;
            const picked =
              group instanceof WaRadioGroup
                ? options.choices.find((choice) => choice.value === group.value)
                : undefined;
            if (picked) options.onChange(picked.value);
          }}
        >
          ${options.choices.map(
            (choice) =>
              html`<wa-radio appearance="button" value=${choice.value}
                >${choice.label}</wa-radio
              >`,
          )}
        </wa-radio-group>
      </div>
    </div>
  `;
}
