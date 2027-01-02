import { Schema } from 'effect';
import {
  settingsTargetParts,
  type SettingsTarget,
} from '@texra/shared/settingsView/settingsTarget';
import {
  COMMAND_CATEGORY,
  commandCatalogById,
  settingsTabByCommand,
  type CommandCatalogEntry,
  type CommandId,
  type SettingsTabCommandId,
} from '@texra/shared/commands/catalog';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import type { IconName } from '@ui/wa/iconNames';
import { SETTINGS_NAV_ENTRIES } from '@ui/settings/settingsNav';
import { texraGuideUrl } from '@ui/copy/guide';
import { platformChord } from './accelerators';
import type { OsPlatform } from '@texra/shared/osPlatform';
import { DESKTOP_SHELL_COMMANDS } from './desktopShellMessages.js';
import type { DesktopPush } from './desktopOutboundMessages.js';
import { WORKBENCH_KIND_META } from './desktopShellState';

export const DESKTOP_LOCAL_COMMANDS = Object.freeze({
  SHOW_LOGS: 'texra.desktop.showLogs',
  CHECK_FOR_UPDATES: 'texra.desktop.checkForUpdates',
  TOGGLE_BOTTOM_BAR: 'texra.desktop.toggleBottomBar',
  TOGGLE_SIDE_PANEL: 'texra.desktop.toggleSidePanel',
  OPEN_LOG_FOLDER: 'texra.desktop.openLogFolder',
  OPEN_WORKSPACE_FOLDER: 'texra.desktop.openWorkspaceFolder',
  SAVE_FILE: 'texra.desktop.saveFile',
  SWITCH_PROJECT: 'texra.desktop.switchProject',
  OPEN_DESKTOP_DOCS: 'texra.desktop.openDesktopDocs',
} as const);

/** The command palette's own command: its shortcut opens the palette, which
 *  neither lists it nor has a menu entry for it. */
export const DESKTOP_COMMAND_PALETTE_ID = 'texra.desktop.showCommands' as const;

export const DESKTOP_DOCS_URL = texraGuideUrl('desktop');

type DesktopLocalCommandId =
  (typeof DESKTOP_LOCAL_COMMANDS)[keyof typeof DESKTOP_LOCAL_COMMANDS];

type DesktopOnlyCommandId =
  | DesktopLocalCommandId
  | typeof DESKTOP_COMMAND_PALETTE_ID;

/** A command as the palette, the menus and the shortcuts read it. */
interface DesktopCommandEntry extends Omit<CommandCatalogEntry, 'id'> {
  /** The palette group. */
  readonly category: string;
}

/** What each desktop-only command is. TeXRA's own are in the app's catalog. */
const DESKTOP_ONLY_COMMANDS = {
  [DESKTOP_LOCAL_COMMANDS.SHOW_LOGS]: {
    title: 'Show Logs',
    category: COMMAND_CATEGORY,
  },
  [DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER]: {
    title: 'Open Logs Folder',
    category: COMMAND_CATEGORY,
  },
  [DESKTOP_COMMAND_PALETTE_ID]: {
    title: 'Show Commands',
    shortTitle: 'Commands',
    category: COMMAND_CATEGORY,
    keybinding: 'ctrl+k',
  },
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_BOTTOM_BAR]: {
    title: 'Show Terminal',
    category: 'View',
    keybinding: 'ctrl+j',
  },
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_SIDE_PANEL]: {
    title: 'Show Files',
    category: 'View',
    keybinding: 'ctrl+alt+b',
  },
  [DESKTOP_LOCAL_COMMANDS.SAVE_FILE]: {
    title: 'Save',
    category: 'File',
    keybinding: 'ctrl+s',
  },
  [DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER]: {
    title: 'Open Project Folder',
    category: 'File',
    keybinding: 'ctrl+o',
  },
  [DESKTOP_LOCAL_COMMANDS.SWITCH_PROJECT]: {
    title: 'Switch Project',
    category: 'File',
  },
  [DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES]: {
    title: 'Check for Updates…',
    category: 'Help',
  },
  [DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS]: {
    title: 'Desktop Documentation',
    category: 'Help',
  },
} as const satisfies Record<DesktopOnlyCommandId, DesktopCommandEntry>;

/** Command `id` as the palette, the menus and the shortcuts read it. */
export function desktopCommandEntry(
  id: DesktopOnlyCommandId | CommandId,
): DesktopCommandEntry {
  if (isDesktopOnlyCommand(id)) return DESKTOP_ONLY_COMMANDS[id];
  return { ...commandCatalogById[id], category: COMMAND_CATEGORY };
}

function isDesktopOnlyCommand(id: string): id is DesktopOnlyCommandId {
  return Object.hasOwn(DESKTOP_ONLY_COMMANDS, id);
}

/** Every command the palette lists and the shortcuts reach, in palette order.
 *  Each category's commands stand together: the palette heads them by it. */
const DESKTOP_PALETTE_COMMANDS = [
  'texra.showMainView',
  'texra.showDashboard',
  // One row per settings page that has a command, in nav order.
  'texra.showModels',
  'texra.showTools',
  'texra.showMemory',
  'texra.showGitSettings',
  DESKTOP_LOCAL_COMMANDS.SHOW_LOGS,
  DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER,
  DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
  DESKTOP_LOCAL_COMMANDS.SWITCH_PROJECT,
  DESKTOP_LOCAL_COMMANDS.SAVE_FILE,
  DESKTOP_LOCAL_COMMANDS.TOGGLE_BOTTOM_BAR,
  DESKTOP_LOCAL_COMMANDS.TOGGLE_SIDE_PANEL,
  DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS,
  DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES,
] as const satisfies readonly (DesktopLocalCommandId | CommandId)[];

export type DesktopCommandId = (typeof DESKTOP_PALETTE_COMMANDS)[number];

/** The commands the main process runs itself, since they reach the OS. Every
 *  other is the renderer's, which main asks for with `desktop:runCommand`. */
export const DESKTOP_MAIN_COMMANDS = Object.freeze([
  DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER,
  DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
  DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS,
  DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES,
] as const satisfies readonly DesktopLocalCommandId[]);

export type DesktopMainCommandId = (typeof DESKTOP_MAIN_COMMANDS)[number];

/** Whether the main process runs command `id` itself. */
export const isDesktopMainCommand = (
  id: DesktopCommandId,
): id is DesktopMainCommandId =>
  (DESKTOP_MAIN_COMMANDS as readonly string[]).includes(id);

/** A native menu click on a command the renderer runs. */
export const DesktopRunCommandMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.RUN_COMMAND),
  id: Schema.Literals(DESKTOP_PALETTE_COMMANDS),
});

const DESKTOP_COMMAND_ICONS = {
  [DESKTOP_LOCAL_COMMANDS.SAVE_FILE]: 'floppy-disk',
  [DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER]: ACTION_ICON.openProject,
  [DESKTOP_LOCAL_COMMANDS.SWITCH_PROJECT]: 'folder',
  'texra.showMainView': ACTION_ICON.add,
  [DESKTOP_LOCAL_COMMANDS.SHOW_LOGS]: WORKBENCH_KIND_META.logs.icon,
  [DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER]: ACTION_ICON.openExternal,
  'texra.showDashboard': ACTION_ICON.settings,
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_BOTTOM_BAR]: WORKBENCH_KIND_META.terminal.icon,
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_SIDE_PANEL]: WORKBENCH_KIND_META.files.icon,
  [DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS]: ACTION_ICON.guide,
  [DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES]: ACTION_ICON.install,
} as const satisfies Record<
  Exclude<DesktopCommandId, SettingsTabCommandId>,
  IconName
>;

/** Bot's mark wherever it is named. Opening Bot is a project message, not a
 *  palette command. */
export const BOT_ICON: IconName = 'robot';
export const BOT_NAME = 'Bot';

/** Command `id`'s icon, on the palette and on every button that runs it. */
export function desktopCommandIcon(id: DesktopCommandId): IconName {
  if (!isSettingsCommand(id)) return DESKTOP_COMMAND_ICONS[id];
  // A section the settings nav draws no icon for.
  if (id === 'texra.showGitSettings') return 'code-branch';
  const { page } = settingsTargetParts(settingsTabByCommand[id]);
  const entry = SETTINGS_NAV_ENTRIES.find(({ panel }) => panel === page);
  if (!entry) throw new Error(`No settings page icon for ${id}`);
  return entry.icon;
}

interface DesktopPaletteEntry {
  id: DesktopCommandId;
  label: string;
  category: string;
  icon: IconName;
  accelerator?: string;
}

/** What the desktop commands do, implemented once, by the renderer. */
export interface DesktopCommandActions {
  showLauncher(): void;
  showLogs(): void;
  showSettings(tab?: SettingsTarget): void;
  /** Hands a command the main process runs to it, by id. */
  runInMain(id: DesktopMainCommandId): void;
  saveFile(): void;
  /** Lists the other open projects to choose one to show. */
  switchProject(): void;
  showTerminal(): void;
  showFiles(): void;
}

export function paletteEntries(platform: OsPlatform): DesktopPaletteEntry[] {
  return DESKTOP_PALETTE_COMMANDS.map((id) => {
    const entry = desktopCommandEntry(id);
    const accelerator =
      entry.keybinding == null
        ? undefined
        : platformChord(entry.keybinding, platform);
    return {
      id,
      label: entry.shortTitle ?? entry.title,
      category: entry.category,
      icon: desktopCommandIcon(id),
      ...(accelerator && { accelerator }),
    };
  });
}

const DESKTOP_COMMAND_HANDLERS = {
  'texra.showMainView': (a) => a.showLauncher(),
  [DESKTOP_LOCAL_COMMANDS.SHOW_LOGS]: (a) => a.showLogs(),
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_BOTTOM_BAR]: (a) => a.showTerminal(),
  [DESKTOP_LOCAL_COMMANDS.TOGGLE_SIDE_PANEL]: (a) => a.showFiles(),
  'texra.showDashboard': (a) => a.showSettings(),
  [DESKTOP_LOCAL_COMMANDS.SAVE_FILE]: (a) => a.saveFile(),
  [DESKTOP_LOCAL_COMMANDS.SWITCH_PROJECT]: (a) => a.switchProject(),
} as const satisfies Record<
  Exclude<DesktopCommandId, SettingsTabCommandId | DesktopMainCommandId>,
  (actions: DesktopCommandActions) => void
>;

/** Run command `id`. The `texra.show*` settings commands open the page the
 *  catalog names for them, as the extension's do. */
export function dispatchDesktopCommand(
  id: DesktopCommandId,
  actions: DesktopCommandActions,
): void {
  if (isSettingsCommand(id)) actions.showSettings(settingsTabByCommand[id]);
  else if (isDesktopMainCommand(id)) actions.runInMain(id);
  else DESKTOP_COMMAND_HANDLERS[id](actions);
}

function isSettingsCommand(id: string): id is SettingsTabCommandId {
  return Object.hasOwn(settingsTabByCommand, id);
}

/** Opens the Settings dialog, on `tab` when one is named. */
export function postDesktopSettingsView(
  postToRenderer: (message: DesktopPush) => void,
  tab: SettingsTarget | undefined,
): void {
  postToRenderer({
    command: DESKTOP_SHELL_COMMANDS.OPEN_SETTINGS,
    ...(tab && { tab }),
  });
}
