/**
 * Settings rows bound to a catalog row: its copy, bounds and allowed values,
 * its value in the host state, and the write a change posts. The calling
 * component must be a `SignalWatcher`, so a new value repaints the row.
 */

import type { TemplateResult } from 'lit';

import {
  hostState,
  settingValue,
  unavailableReason,
} from '@ui/settings/settingsState';
import {
  settingNumberBounds,
  settingTextValue,
} from '@texra/shared/settingsView/settingRows';
import { askHost } from '@ui/settings/settingsHost';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import type { StateSettingValue } from '@texra/shared/settingsView/settingsViewMessages';
import type { SettingRow } from '@texra-ai/worldline/schemas';
import {
  renderSettingsNumberRow,
  renderSettingsToggleRow,
  type SettingsNumberRowOptions,
} from '@ui/wa/settingsSection';

/** Write one catalog row by its wire key. `null` clears it back to the
 *  catalog default. */
export function postStateSetting(key: string, value: StateSettingValue): void {
  askHost((host) => host.updateStateSetting({ key, value }));
}

/** Write the text typed into a row's field, as every host reads it. */
export const postSettingText = (row: SettingRow, text: string): void =>
  postStateSetting(row.key, settingTextValue(row, text));

/** A switch. Like each row below, it says so when it needs a project and
 *  none is open. */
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

/** A number. The row repaints on every send of the settings page, so a
 *  rejected edit gives way to the saved value. */
export function renderStateSettingNumberRow(
  row: SettingRow<number>,
  options: Pick<SettingsNumberRowOptions, 'step' | 'unit'>,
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
