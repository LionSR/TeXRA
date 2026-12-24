/**
 * Catalog-driven settings controls.
 *
 * Every state-backed control in this view writes through the one
 * `updateStateSetting` procedure keyed by a catalog row's key, and reads its
 * value from the host state by that row and its copy, bounds and allowed
 * values from that same row. These helpers own both halves so no tab
 * passes a value down, re-derives "read the control, post the write" or
 * re-derives the enum option list from the catalog.
 */

// Local imports - shared webview
import type { TemplateResult } from 'lit';

import {
  hostState,
  settingValue,
  unavailableReason,
} from '@ui/settings/settingsState';
import {
  settingEnumChoices,
  settingNumberBounds,
  settingTextValue,
} from '@texra/shared/settingsView/settingRows';
import { askHost } from '@ui/settings/settingsHost';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import type { StateSettingValue } from '@texra/shared/settingsView/settingsViewMessages';
import type { SettingRow } from '@texra-ai/worldline/schemas';
import {
  renderSettingsNumberRow,
  renderSettingsChoiceRow,
  renderSettingsToggleRow,
  type SettingsNumberRowOptions,
} from '@ui/wa/settingsSection';

/**
 * Write one catalog row by its wire key. `null` clears it back to the catalog
 * default. `StateSettingValue` is the wire schema's own type, so the accepted
 * value shapes cannot drift from what the backend validates (the row's
 * schema performs the narrower per-row validation backend-side).
 */
export function postStateSetting(key: string, value: StateSettingValue): void {
  askHost((host) => host.updateStateSetting({ key, value }));
}

/** Write the text typed into a row's field, as every host reads it. */
export const postSettingText = (row: SettingRow, text: string): void =>
  postStateSetting(row.key, settingTextValue(row, text));

/**
 * The shared switch row, bound to a catalog row: the label and description
 * are the row's own (the same copy every other host shows for it), the value
 * is the row's in the host state, and flipping it posts the write itself, so a
 * tab supplies only the row. A row that needs a project says so while none is
 * open, as each row below does. The calling component must be a
 * `SignalWatcher` so a new value repaints it.
 */
export function renderStateSettingToggleRow(
  row: SettingRow<boolean>,
  options: { readonly disabled?: boolean } = {},
): TemplateResult {
  return renderSettingsToggleRow({
    label: row.title,
    description: row.description,
    checked: settingValue(row),
    disabled: options.disabled,
    unavailable: unavailableReason(row),
    onChange: (checked) => postStateSetting(row.key, checked),
  });
}

/** A number row's own options. The label and help text are the catalog
 *  row's (the words every host shows for it), as are the bounds, value,
 *  write and acknowledgement. */
type StateSettingNumberRowOptions = Omit<
  SettingsNumberRowOptions,
  | 'label'
  | 'description'
  | 'unavailable'
  | 'value'
  | 'onChange'
  | 'ackGeneration'
  | 'min'
  | 'max'
>;

/**
 * The number counterpart of {@link renderStateSettingToggleRow}. A committed
 * value posts the write, and the row repaints on every send of the
 * settings page, so a rejected edit gives way to the saved value. The
 * bounds are the row schema's; step and unit stay the caller's.
 */
export function renderStateSettingNumberRow(
  row: SettingRow<number>,
  options: StateSettingNumberRowOptions = {},
): TemplateResult {
  const entry = TEXRA_SETTINGS.settingsViewRow(row.key);
  return renderSettingsNumberRow({
    label: entry.title,
    description: entry.description,
    ...settingNumberBounds(row),
    ...options,
    unavailable: unavailableReason(row),
    value: settingValue(row),
    ackGeneration: hostState.get().settings?.revision ?? 0,
    onChange: (text) => postSettingText(row, text),
  });
}

/**
 * The choice counterpart of {@link renderStateSettingToggleRow}: label, help
 * text, and options (with their per-value descriptions) all come from the
 * catalog row, and a change posts the write itself.
 */
export function renderStateSettingChoiceRow(
  row: SettingRow<string>,
): TemplateResult {
  const entry = TEXRA_SETTINGS.settingsViewRow(row.key);
  return renderSettingsChoiceRow({
    label: entry.title,
    description: entry.description,
    unavailable: unavailableReason(row),
    value: settingValue(row),
    choices: settingEnumChoices(entry) ?? [],
    onChange: (selected) => postStateSetting(row.key, selected),
  });
}
