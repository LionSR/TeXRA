// The Electron shell window of the desktop: its chrome, its first-paint
// presentation and its content. Nothing here knows a project or a session.

import { Effect } from 'effect';
import { app, BrowserWindow, nativeTheme } from 'electron';
import type { DesktopThemePreference } from '../shared/desktopShellMessages.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';

// Match the palette values in `@ui/styles/standalonePalette.css`
// (`--desktop-color-background`, `--desktop-color-sidebar`,
// `--desktop-color-foreground`, `--wa-height-header`); change them together.
const WINDOW_CHROME = Object.freeze({
  light: Object.freeze({
    background: '#fbfcfe',
    titleBar: '#f0f2f6',
    titleBarSymbol: '#202632',
  }),
  dark: Object.freeze({
    background: '#16191d',
    titleBar: '#111317',
    titleBarSymbol: '#e8ebef',
  }),
});
const TITLE_BAR_OVERLAY_HEIGHT = 44;

function chromePalette(dark: boolean) {
  return dark ? WINDOW_CHROME.dark : WINDOW_CHROME.light;
}

function titleBarOverlayOptions(dark: boolean) {
  const colors = chromePalette(dark);
  return {
    color: colors.titleBar,
    symbolColor: colors.titleBarSymbol,
    height: TITLE_BAR_OVERLAY_HEIGHT,
  };
}

// Only the background follows a theme switch. On Windows and Linux,
// Electron enables the title bar overlay only for `titleBarStyle: 'hidden'`;
// this window uses `hiddenInset`, so it has no overlay there and
// `setTitleBarOverlay` throws. Thrown from the `nativeTheme` listener, that
// froze the main process.
function applyWindowChrome(window: BrowserWindow, dark: boolean): void {
  if (window.isDestroyed()) return;
  window.setBackgroundColor(chromePalette(dark).background);
}

/** Keep Electron's native window frame, menus and dialogs aligned with the
 *  renderer's active theme. */
export function syncDesktopWindowTheme(
  window: BrowserWindow,
  preference: DesktopThemePreference,
  dark: boolean,
): void {
  if (nativeTheme.themeSource !== preference) {
    nativeTheme.themeSource = preference;
  }
  applyWindowChrome(window, dark);
}

/** The window, owned by the scope it opens in. It is already destroyed once
 *  the user closed it; a close that comes from the scope (a failed open, the
 *  process shutting down) takes it with it. */
export const openDesktopBrowserWindow = (options: {
  readonly title: string;
  /** The built preload script. */
  readonly preload: string;
}) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const dark = nativeTheme.shouldUseDarkColors;
      const window = new BrowserWindow({
        // The task canvas remains useful with a project sidebar and an
        // optional workbench open beside it at the default size.
        width: 1280,
        height: 860,
        minWidth: 860,
        minHeight: 600,
        // Present the window only after Chromium has painted its first
        // frame. Relying on BrowserWindow's implicit show can strand a
        // hidden-inset window behind the launching macOS Space while the app
        // itself is active.
        show: false,
        focusable: !DESKTOP_HEADLESS,
        skipTaskbar: DESKTOP_HEADLESS,
        title: options.title,
        // Frameless chrome. The OS title bar was a dead 28px strip in the
        // app's own color scheme that no amount of theming could reach, and
        // it visually cut the window off from the shell below it.
        //
        // `hiddenInset` (macOS) keeps the traffic-light buttons but removes
        // the bar, so the desktop shell header becomes the drag region. On
        // Windows/Linux, Electron draws a `titleBarOverlay` only for
        // `titleBarStyle: 'hidden'`, so under `hiddenInset` the option below
        // has no effect there and those windows keep their system frame.
        titleBarStyle: 'hiddenInset',
        // Inset the traffic lights so they sit centred in the 48px header
        // rather than crowding its top-left corner.
        ...(process.platform === 'darwin'
          ? { trafficLightPosition: { x: 18, y: 18 } }
          : { titleBarOverlay: titleBarOverlayOptions(dark) }),
        // Match the operating-system theme before the renderer paints to
        // avoid a contrasting flash behind the frameless window.
        backgroundColor: chromePalette(dark).background,
        webPreferences: {
          offscreen: DESKTOP_HEADLESS,
          backgroundThrottling: !DESKTOP_HEADLESS,
          preload: options.preload,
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
      const followSystemTheme = (): void => {
        if (nativeTheme.themeSource !== 'system') return;
        applyWindowChrome(window, nativeTheme.shouldUseDarkColors);
      };
      nativeTheme.on('updated', followSystemTheme);
      window.once('closed', () => {
        nativeTheme.off('updated', followSystemTheme);
      });
      return { window, followSystemTheme };
    }),
    ({ window: opened, followSystemTheme }) =>
      Effect.sync(() => {
        nativeTheme.off('updated', followSystemTheme);
        if (!opened.isDestroyed()) opened.destroy();
      }),
  ).pipe(Effect.map(({ window }) => window));

/** Show the window on its first paint and start loading the renderer. */
export function loadDesktopWindow(
  window: BrowserWindow,
  /** The built renderer page, loaded when no dev server serves one. */
  rendererPage: string,
): void {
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
  window.webContents.once('did-finish-load', () => {
    // `ready-to-show` is not guaranteed when the page is already cached, so
    // keep load completion as an idempotent presentation fallback.
    present();
  });
  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(rendererPage);
  }
}
