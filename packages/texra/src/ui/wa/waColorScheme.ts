/**
 * Keep Web Awesome's color-scheme class (`wa-light` / `wa-dark`) on the
 * document root in step with the host theme: the
 * `<body data-vscode-theme-kind="vscode-<kind>">` VS Code and the desktop
 * renderer (`applyHostBodyTheme`) set, or `prefers-color-scheme` without one.
 * VS Code's body classes do not decide: a light high-contrast theme carries
 * the dark one's class as well.
 */
import type { Theme } from '@texra/shared/ipc';

/** The host theme kinds we recognize. Single source for the `vscode-*`
 *  class names and the kind→darkness mapping. */
const THEME_KINDS = [
  'light',
  'dark',
  'high-contrast',
  'high-contrast-light',
] as const satisfies readonly Theme[];

/** Every `vscode-<kind>` body class, derived from THEME_KINDS.
 *  `applyHostBodyTheme` strips these on re-apply. */
export const THEME_CLASSES: readonly string[] = Object.freeze(
  THEME_KINDS.map((kind) => `vscode-${kind}`),
);

/** Whether a `Theme` kind renders as dark. 'high-contrast' is VS Code's name
 *  for the dark one. */
export function themeIsDark(theme: Theme): boolean {
  return theme === 'dark' || theme === 'high-contrast';
}

let observer: MutationObserver | null = null;
const schemeListeners = new Set<() => void>();
let notifyQueued = false;

function scheduleSchemeNotify(): void {
  if (notifyQueued || schemeListeners.size === 0) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of [...schemeListeners]) listener();
  });
}

/**
 * Subscribe to host color-scheme updates (light/dark swaps and host theme
 * kind changes), at most one notification per microtask. Returns the
 * unsubscribe.
 */
export function onWaColorSchemeChange(listener: () => void): () => void {
  schemeListeners.add(listener);
  return () => {
    schemeListeners.delete(listener);
  };
}

function isDarkTheme(): boolean {
  const kind = document.body?.dataset.vscodeThemeKind;
  if (kind) {
    const theme = THEME_KINDS.find((known) => `vscode-${known}` === kind);
    return theme !== undefined && themeIsDark(theme);
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Put `wa-light` or `wa-dark` on `<html>`. Listeners hear a change of class,
 * and with `notify` also a theme change that keeps it.
 */
export function setWaColorScheme(dark: boolean, notify = false): void {
  const { classList } = document.documentElement;
  const changed = !classList.contains(dark ? 'wa-dark' : 'wa-light');
  classList.toggle('wa-dark', dark);
  classList.toggle('wa-light', !dark);
  if (changed || notify) scheduleSchemeNotify();
}

export function applyInitialWaColorScheme(): void {
  setWaColorScheme(isDarkTheme());
  if (observer) return;
  const themeChanged = () => setWaColorScheme(isDarkTheme(), true);
  observer = new MutationObserver(themeChanged);
  // Body may not exist yet if this module loads before <body> parses.
  const start = (): void => {
    if (!document.body) {
      requestAnimationFrame(start);
      return;
    }
    setWaColorScheme(isDarkTheme());
    observer?.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-vscode-theme-kind'],
    });
  };
  start();
  // Also react to OS-level dark-mode changes when the host hasn't set a kind.
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', themeChanged);
}
