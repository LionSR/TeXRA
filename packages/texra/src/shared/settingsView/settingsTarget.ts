/**
 * Where a settings link lands. A leaf over `effect` alone, so the session
 * shell's `openSettings` request can carry a target without pulling the
 * settings-view wire format into the conversation webview.
 */
import { Schema } from 'effect';

/**
 * The settings pages in nav order — single source of truth for tab names,
 * spelled the one way they travel: the panel name on the wire (`SET_TAB.tab`)
 * and in every `data-panel` selector.
 * Retired internal panels are removed together with their producers and
 * command surfaces so no stale IPC target remains.
 */
export const SETTINGS_TAB_ORDER = Object.freeze([
  'general',
  'projects',
  'models',
  'agents',
  'memory',
  'plugins',
  'slack',
  'latex',
] as const);

/**
 * Webview panel-addressing key for a tab, e.g. `'agents'`. A literal union
 * over {@link SETTINGS_TAB_ORDER}, so an appended tab widens it and
 * exhaustiveness-checked switches (SettingsApp's `renderActivePanel`) become
 * compile errors until they add a case — the same effect the
 * `Record<SettingsTabPanelName, …>` metadata maps have.
 */
export type SettingsTabPanelName = (typeof SETTINGS_TAB_ORDER)[number];

/**
 * Each page's sections in sub-tab order; a page with fewer than two shows no
 * second nav row. `vscode` (LaTeX) exists on the extension only.
 */
export const SETTINGS_PAGE_SECTIONS = Object.freeze({
  projects: Object.freeze([] as const),
  models: Object.freeze(['subscriptions', 'keys', 'models'] as const),
  agents: Object.freeze(['skills', 'advanced'] as const),
  plugins: Object.freeze([] as const),
  slack: Object.freeze([] as const),
  latex: Object.freeze(['dependencies', 'compile', 'vscode'] as const),
  memory: Object.freeze([] as const),
  general: Object.freeze(['appearance', 'approval', 'privacy', 'git'] as const),
} as const satisfies Record<SettingsTabPanelName, readonly string[]>);

/** A section of page `P`, e.g. `'skills'` for `'agents'`. */
export type SettingsSectionName<
  P extends SettingsTabPanelName = SettingsTabPanelName,
> = (typeof SETTINGS_PAGE_SECTIONS)[P][number];

/**
 * Where a settings link lands: a page (on its remembered section), or one
 * section of it spelled `page/section`, e.g. `'agents/skills'`.
 */
export type SettingsTarget =
  | SettingsTabPanelName
  | {
      [P in SettingsTabPanelName]: `${P}/${SettingsSectionName<P>}`;
    }[SettingsTabPanelName];

/** The page a target names, and its section when it names one. */
export function settingsTargetParts(target: SettingsTarget): {
  readonly page: SettingsTabPanelName;
  readonly section?: SettingsSectionName;
} {
  // cast: a target is a page or its `page/section` pair, and no name holds
  // a slash.
  const [page, section] = target.split('/') as [
    SettingsTabPanelName,
    SettingsSectionName?,
  ];
  return { page, section };
}

export const SettingsTargetSchema = Schema.Literals(
  // `flatMap` over the page table yields `string[]`; every element is a page
  // or one of its `page/section` pairs, which is exactly `SettingsTarget`.
  // cast: the elements are every page and page/section pair, none other.
  SETTINGS_TAB_ORDER.flatMap((page) => [
    page,
    ...SETTINGS_PAGE_SECTIONS[page].map((section) => `${page}/${section}`),
  ]) as [SettingsTarget, ...SettingsTarget[]],
);
