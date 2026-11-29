import { Schema } from 'effect';
import { SettingsTargetSchema } from '@texra/shared/settingsView/settingsTarget';

export const DESKTOP_SHELL_COMMANDS = Object.freeze({
  OPEN_SETTINGS: 'desktop:openSettings',
  OPEN_LINK: 'desktop:openLink',
  RUN_COMMAND: 'desktop:runCommand',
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
