// The Electron shell window of the desktop: its chrome, its first-paint
// presentation and its content. Nothing here knows a project or a session.

import { randomBytes } from 'node:crypto';

import { Effect } from 'effect';
import { app, BrowserWindow, nativeTheme } from 'electron';
import type { DesktopThemePreference } from '../shared/desktopShellMessages.js';
import { APP_ORIGIN } from '../shared/appScheme.js';
import { SCRIPT_NONCE_ARGUMENT } from '../shared/hostBridgeChannels.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';

// Match the palette values in `@ui/styles/standalonePalette.css`
// (`--desktop-color-background`, `--desktop-color-sidebar`,
// `--desktop-color-foreground`, `--wa-height-header`); change them together.
const windowChrome = (dark: boolean) =>
  dark
    ? {
        background: '#16191d',
        titleBar: { color: '#111317', symbolColor: '#e8ebef', height: 44 },
      }
    : {
        background: '#fbfcfe',
        titleBar: { color: '#f0f2f6', symbolColor: '#202632', height: 44 },
      };

/** Keep Electron's native window frame, menus and dialogs aligned with the
 *  renderer's active theme, which the renderer reports on each change. */
export function syncDesktopWindowTheme(
  window: BrowserWindow,
  preference: DesktopThemePreference,
  dark: boolean,
): void {
  if (nativeTheme.themeSource !== preference) {
    nativeTheme.themeSource = preference;
  }
  if (window.isDestroyed()) return;
  const chrome = windowChrome(dark);
  window.setBackgroundColor(chrome.background);
  if (process.platform !== 'darwin') window.setTitleBarOverlay(chrome.titleBar);
}

/** The nonce the page's content policy lets an inline script run under, new
 *  for each start of the app. The preload hands it to the page. */
export const SCRIPT_NONCE = randomBytes(24).toString('base64url');

/** The window, destroyed with the scope it opens in unless the user closed it
 *  first. */
export const openDesktopBrowserWindow = (options: {
  readonly title: string;
  readonly preload: string;
}) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const chrome = windowChrome(nativeTheme.shouldUseDarkColors);
      const window = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 860,
        minHeight: 600,
        // `loadDesktopWindow` shows it: an implicit show can leave the window
        // behind the launching macOS Space.
        show: false,
        focusable: !DESKTOP_HEADLESS,
        skipTaskbar: DESKTOP_HEADLESS,
        title: options.title,
        // The shell's header is the drag region. macOS keeps its traffic
        // lights over it, inset to sit centred; elsewhere `titleBarOverlay`
        // draws the window's buttons there.
        ...(process.platform === 'darwin'
          ? {
              titleBarStyle: 'hiddenInset',
              trafficLightPosition: { x: 18, y: 18 },
            }
          : {
              titleBarStyle: 'hidden',
              titleBarOverlay: chrome.titleBar,
            }),
        // The system's theme, so nothing flashes before the page paints.
        backgroundColor: chrome.background,
        webPreferences: {
          offscreen: DESKTOP_HEADLESS,
          backgroundThrottling: !DESKTOP_HEADLESS,
          preload: options.preload,
          additionalArguments: [`${SCRIPT_NONCE_ARGUMENT}${SCRIPT_NONCE}`],
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
        },
      });
      // Native content/resize operations can mark an offscreen window visible
      // independently of our first-paint presentation callback.
      if (DESKTOP_HEADLESS) window.on('show', () => window.hide());
      return window;
    }),
    (opened) =>
      Effect.sync(() => {
        if (!opened.isDestroyed()) opened.destroy();
      }),
  );

/** Show the window on its first paint and start loading the renderer: the
 *  built page, unless a dev server serves one. */
export function loadDesktopWindow(window: BrowserWindow): void {
  let presented = false;
  const present = (): void => {
    if (DESKTOP_HEADLESS || presented || window.isDestroyed()) return;
    presented = true;
    window.center();
    window.show();
    if (process.platform === 'darwin') app.focus({ steal: true });
    window.focus();
  };
  window.once('ready-to-show', present);
  // `ready-to-show` is not guaranteed when the page is already cached.
  window.webContents.once('did-finish-load', present);
  void window.loadURL(
    process.env.ELECTRON_RENDERER_URL || `${APP_ORIGIN}/index.html`,
  );
}
