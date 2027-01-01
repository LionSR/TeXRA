// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { live } from 'lit/directives/live.js';

// Web Awesome switch, radio group + input (the rows render them; the input
// and the group are checked by class)
import '@awesome.me/webawesome/dist/components/radio/radio.js';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import WaInput from '@awesome.me/webawesome/dist/components/input/input.js';
import WaRadioGroup from '@awesome.me/webawesome/dist/components/radio-group/radio-group.js';

// Local imports - Web Awesome
import { waIcon } from './webAwesomeIcons';

interface SettingsSectionHeadingOptions {
  readonly title: string | TemplateResult;
  readonly description?: string | TemplateResult;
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
      @click=${options.onToggle}
    >
      ${waIcon('chevron-right', { className: 'disclosure-chevron' })}
      ${options.content}
    </wa-button>
  `;
}

interface SettingsRowOptions {
  readonly label: string | TemplateResult;
  /** The id of the control the label names. */
  readonly labelFor?: string;
  /** The control repeats the label itself (a radio group, a select), so the
   *  row's label is for the eye only. So is the help, unless `helpId` lets the
   *  control be described by it. Buttons do not repeat the label: leave this
   *  out, and the label and help are read as text. */
  readonly selfLabelled?: true;
  readonly help?: string | TemplateResult;
  /** An id for the help text, for a control it describes. */
  readonly helpId?: string;
  /** A switch row keeps its switch beside its text in a narrow view. */
  readonly toggle?: boolean;
  readonly control: TemplateResult;
}

/**
 * The one row of a Settings page: label and help on the left, the control in
 * the control slot. Every settings control sits in this row, so its label
 * width, type and spacing are decided once (`settingsRowStyles`).
 */
export function renderSettingsRow(options: SettingsRowOptions): TemplateResult {
  // prettier-ignore
  const label = options.labelFor
    ? html`<label class="settings-row-label" for=${options.labelFor}>${options.label}</label>`
    : html`<span class="settings-row-label" aria-hidden=${options.selfLabelled ? 'true' : nothing}>${options.label}</span>`;
  const helpForEyeOnly = options.selfLabelled && !options.helpId;
  // prettier-ignore
  const help = options.help
    ? html`<span class="settings-row-help" id=${options.helpId ?? nothing} aria-hidden=${helpForEyeOnly ? 'true' : nothing}>${options.help}</span>`
    : nothing;
  return html`
    <div class="settings-row ${options.toggle ? 'is-toggle' : ''}">
      <div class="settings-row-text">${label}${help}</div>
      <div class="settings-row-control">${options.control}</div>
    </div>
  `;
}

interface SettingsToggleRowOptions {
  readonly label: string;
  readonly description?: string | TemplateResult;
  /** Why the row cannot be changed now: its help says so, and its control
   *  is disabled. */
  readonly unavailable?: string | undefined;
  readonly checked: boolean;
  readonly disabled?: boolean;
  /** Called with the switch's new state. */
  readonly onChange: (checked: boolean) => void;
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
  return renderSettingsRow({
    label: options.label,
    labelFor: id,
    help: options.unavailable ?? options.description,
    toggle: true,
    // prettier-ignore
    control: html`<wa-switch
      id=${id}
      .checked=${live(options.checked)}
      ?disabled=${options.disabled || options.unavailable !== undefined}
      @change=${(event: Event) => {
        if (event.currentTarget instanceof WaSwitch)
          options.onChange(event.currentTarget.checked);
      }}
      ><span class="visually-hidden">${options.label}</span></wa-switch
    >`,
  });
}

export interface SettingsNumberRowOptions {
  readonly label: string;
  readonly description: string;
  /** As a switch row's. */
  readonly unavailable: string | undefined;
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Optional unit text rendered beside the input. */
  readonly unit?: string;
  /** Takes the field's text as typed; a cleared field is empty text. */
  readonly onChange: (text: string) => void;
  /** The parent's acknowledgement generation: a bump repaints the saved
   *  value over a rejected edit even when the host rebroadcast it unchanged.
   *  Required: without one, a rejected edit would stay painted. */
  readonly ackGeneration: number;
}

/**
 * The numeric settings row the catalog-bound rows use. The visible label is
 * a real `<label for>` (see the toggle row for the accessibility rationale).
 */
export function renderSettingsNumberRow(
  options: SettingsNumberRowOptions,
): TemplateResult {
  const id = settingsRowId('number', options.label);
  const shown = String(options.value);

  const handleChange = (event: Event): void => {
    const input = event.target;
    if (!(input instanceof WaInput)) return;
    // A number input reads empty for unparseable text too; only a field the
    // user emptied is a change.
    if (input.input.validity.badInput) input.value = shown;
    else options.onChange(input.value ?? '');
  };

  return renderSettingsRow({
    label: options.label,
    labelFor: id,
    help: options.unavailable ?? options.description,
    control: html`
      <wa-input
        id=${id}
        class="setting-number-input"
        type="number"
        ?disabled=${options.unavailable !== undefined}
        .value=${
          // Only a new value or an acknowledgement repaints the field: any
          // other re-render (a ticker, an unrelated row) would erase digits
          // typed but not yet committed.
          guard([shown, options.ackGeneration], () => live(shown))
        }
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
    `,
  });
}

interface SettingsChoiceRowOptions<T extends string> {
  readonly label: string;
  /** What the setting decides, for a chosen option that says nothing itself. */
  readonly description?: string;
  /** As a switch row's. */
  readonly unavailable?: string | undefined;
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
 * The help is why the row is unavailable, else the chosen option's
 * description, else the setting's.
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
  const help =
    options.unavailable ?? chosen?.description ?? options.description;
  return renderSettingsRow({
    label: options.label,
    selfLabelled: true,
    help,
    helpId: `${id}-help`,
    control: html`
      <wa-radio-group
        id=${id}
        class="settings-choice"
        label=${options.label}
        orientation="horizontal"
        aria-describedby=${help ? `${id}-help` : nothing}
        ?disabled=${options.unavailable !== undefined}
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
    `,
  });
}
