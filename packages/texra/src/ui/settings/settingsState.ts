/**
 * Module-level reactive state for the Settings view: what the host last said
 * ({@link hostState}, written only by the connection in `settingsHost.ts`),
 * and the page shown, which the user's navigation and the host both select.
 *
 * Singleton scope: only one Settings view per webview/page. If we ever need
 * multiple independent settings instances on the same page, this file must be
 * promoted to a per-instance store.
 */

import type { SettingRow } from '@texra-ai/worldline/schemas';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { isProjectSetting } from '@texra/shared/settingsView/settingRows';
import type { SettingsHostState } from '@texra/shared/settingsView/settingsViewMessages';
import {
  settingsTargetParts,
  type SettingsSectionName,
  type SettingsTabPanelName,
  type SettingsTarget,
} from '@texra/shared/settingsView/settingsTarget';
import { signal } from '@lit-labs/signals';

/** The host's state as last sent; a page absent here has not arrived yet,
 *  which its tab renders as loading, never as empty. */
export const hostState = signal<SettingsHostState>({});

/**
 * The value of one settings catalog row on the `settings` page: the stored
 * one once the host has sent it, else the row's default. A row the settings
 * view does not show throws, since its default would silently render forever.
 */
export function settingValue<A>(row: SettingRow<A>): A {
  const { key } = TEXRA_SETTINGS.settingsViewRow(row.key);
  const { settings } = hostState.get();
  // cast: the value under the row's key was checked by the row's own schema.
  return (
    settings ? settings.values[key] : TEXRA_SETTINGS.catalog.defaultOf(key)
  ) as A;
}

/** Why a settings row cannot be changed now, or `undefined` when it can: a
 *  row written for a project needs one open. */
export const unavailableReason = (row: SettingRow): string | undefined =>
  hostState.get().settings?.hasProject === false && isProjectSetting(row)
    ? 'Open a project folder to change this.'
    : undefined;

// ---------------------------------------------------------------------------
// Tab state
// ---------------------------------------------------------------------------
/**
 * Opening panel when the host asks for the settings view without naming a tab:
 * General, where application preferences live. Model setup links target
 * Models explicitly. The page on screen is no project's value, so a new
 * connection keeps it: a project switch under an open view leaves the reader
 * in place.
 */
export const selectedPanel = signal<SettingsTabPanelName>('general');

/**
 * The sub-tab last shown on each page, kept while the view lives so returning
 * to a page lands where the user left it. A page with no entry shows its
 * first section.
 */
export const selectedSections = signal<{
  readonly [P in SettingsTabPanelName]?: SettingsSectionName<P>;
}>({});

/** Show a page, on `section` when one is named, else where it was left. */
export function selectSettingsPage(
  page: SettingsTabPanelName,
  section: SettingsSectionName | undefined,
): void {
  selectedPanel.set(page);
  if (section)
    selectedSections.set({ ...selectedSections.get(), [page]: section });
}

/** Show where a link or a host command points. */
export function selectSettingsTarget(target: SettingsTarget): void {
  const { page, section } = settingsTargetParts(target);
  selectSettingsPage(page, section);
}
