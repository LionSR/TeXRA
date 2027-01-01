// The native application menu. Its items carry no accelerator: the renderer's
// shortcut registry handles the keys, so an editor or a terminal sees them
// first.

import {
  DESKTOP_LOCAL_COMMANDS,
  paletteEntries,
  type DesktopCommandId,
} from '../shared/desktopCommandSurface.js';
import { osPlatformOf } from '@texra/shared/osPlatform';

import type { MenuItemConstructorOptions } from 'electron';

const HOST_PLATFORM = osPlatformOf(process.platform);

type MenuTemplate = MenuItemConstructorOptions[];

export function buildDesktopMenuTemplate(
  run: (id: DesktopCommandId) => void,
  /** File > Open Recent: the closed projects the registry remembers. */
  recent: {
    readonly roots: readonly string[];
    open(root: string): void;
    clear(): void;
  },
): MenuTemplate {
  const entries = paletteEntries(HOST_PLATFORM);
  const commandItem = (id: DesktopCommandId): MenuItemConstructorOptions => {
    const entry = entries.find((item) => item.id === id);
    if (!entry) throw new Error(`Missing desktop menu entry: ${id}`);
    return { label: entry.label, click: () => run(id) };
  };
  const mac = HOST_PLATFORM === 'darwin';
  const settingsItem = {
    ...commandItem('texra.showDashboard'),
    label: 'Settings…',
  };
  const appMenu: MenuItemConstructorOptions = {
    role: 'appMenu',
    submenu: [
      { role: 'about' },
      commandItem(DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES),
      { type: 'separator' },
      settingsItem,
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  };
  const fileMenu: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      commandItem('texra.showMainView'),
      commandItem(DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER),
      {
        label: 'Open Recent',
        submenu:
          recent.roots.length === 0
            ? [{ label: 'No Recent Projects', enabled: false }]
            : [
                ...recent.roots.map((root) => ({
                  label: root,
                  click: () => recent.open(root),
                })),
                { type: 'separator' },
                { label: 'Clear Recent', click: () => recent.clear() },
              ],
      },
      { type: 'separator' },
      commandItem(DESKTOP_LOCAL_COMMANDS.SAVE_FILE),
      ...(mac ? [] : [settingsItem, { type: 'separator' as const }]),
      { role: mac ? 'close' : 'quit' },
    ],
  };

  return [
    ...(mac ? [appMenu] : []),
    fileMenu,
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        commandItem(DESKTOP_LOCAL_COMMANDS.TOGGLE_SIDE_PANEL),
        commandItem(DESKTOP_LOCAL_COMMANDS.TOGGLE_BOTTOM_BAR),
        commandItem(DESKTOP_LOCAL_COMMANDS.SHOW_LOGS),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      role: 'help',
      submenu: [
        commandItem(DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS),
        ...(mac ? [] : [commandItem(DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES)]),
        { type: 'separator' },
        commandItem(DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER),
      ],
    },
  ];
}
