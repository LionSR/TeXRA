import { Schema } from 'effect';
import { SettingsTargetSchema } from '@texra/shared/settingsView/settingsTarget';

export const DESKTOP_SHELL_COMMANDS = Object.freeze({
  OPEN_SETTINGS: 'desktop:openSettings',
  OPEN_LINK: 'desktop:openLink',
  RUN_COMMAND: 'desktop:runCommand',
  SET_UPDATE_MODE: 'desktop:setUpdateMode',
  UPDATE_STATUS: 'desktop:updateStatus',
  SET_THEME: 'desktop:setTheme',
} as const);

/** The desktop appearance preference: follow the OS, or pin light/dark. */
export const DesktopThemePreferenceSchema = Schema.Literals([
  'system',
  'light',
  'dark',
]);
export type DesktopThemePreference = typeof DesktopThemePreferenceSchema.Type;

/** Settings is a popup dialog over the shell, not a workbench tab. It opens
 *  on `tab` when one is named, else where it was left. */
export const DesktopOpenSettingsMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.OPEN_SETTINGS),
  tab: Schema.optional(SettingsTargetSchema),
});

/** A web link the user clicked in a message: it opens in their browser. */
export const DesktopOpenLinkMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.OPEN_LINK),
  url: Schema.String,
});

/** Syncs the renderer's resolved appearance to Electron's native chrome
 *  (window background, title bar overlay, native menus/dialogs). */
export const DesktopSetThemeMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.SET_THEME),
  preference: DesktopThemePreferenceSchema,
  dark: Schema.Boolean,
});

export const DesktopUpdateModeSchema = Schema.Literals([
  'auto',
  'notify',
  'off',
]);
export type DesktopUpdateMode = typeof DesktopUpdateModeSchema.Type;

export const DesktopSetUpdateModeMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.SET_UPDATE_MODE),
  mode: DesktopUpdateModeSchema,
});

/** The main process alone selects an installer. The renderer can set
 *  preferences and request the native dialog, never supply a URL or quit. */
export const DesktopUpdateStatusMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SHELL_COMMANDS.UPDATE_STATUS),
  status: Schema.Struct({
    currentVersion: Schema.NonEmptyString,
    mode: DesktopUpdateModeSchema,
    canInstall: Schema.Boolean,
    unavailable: Schema.optional(Schema.String),
    update: Schema.NullOr(
      Schema.Struct({
        version: Schema.NonEmptyString,
        percent: Schema.optional(Schema.Int),
        state: Schema.Literals([
          'manual',
          'available',
          'downloading',
          'ready',
          'failed',
        ]),
      }),
    ),
  }),
});
export type DesktopUpdateStatus =
  (typeof DesktopUpdateStatusMessageSchema.Type)['status'];
export type DesktopUpdate = DesktopUpdateStatus['update'];
