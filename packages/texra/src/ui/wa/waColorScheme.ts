import type { Theme } from '@texra/shared/ipc';
/**
 * Apply Web Awesome's native color-scheme classes (wa-light / wa-dark) onto
 * the document root, mirroring the host theme.
 *
 * Detection sources (in priority order):
 *   1. VS Code sets <body data-vscode-theme-kind="vscode-<kind>">, watched
 *      with a MutationObserver. Its body classes do not decide: a light
 *      high-contrast theme carries the dark one's class as well.
 *   2. The desktop renderer sets the same attribute (`applyHostBodyTheme`).
 *   3. Fallback: prefers-color-scheme media query.
 *
 * The observer also keeps the html class in sync if the host swaps themes
 * mid-session (e.g. user toggles VS Code light/dark).
 *
 * This module is the single owner of the theme-kind vocabulary: the
 * kind→darkness mapping (`themeIsDark`) and the derived `vscode-*`
 * body-class list (`THEME_CLASSES`) live here, and `hostTheme.ts` imports them
 * rather than re-encoding a parallel copy.
 */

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

interface SchemeNotifyState {
  readonly listeners: Set<() => void>;
  queued: boolean;
}

let observer: MutationObserver | null = null;
const schemeStateByDoc = new WeakMap<Document, SchemeNotifyState>();

function getSchemeState(): SchemeNotifyState | null {
  if (typeof document === 'undefined') return null;
  let state = schemeStateByDoc.get(document);
  if (!state) {
    state = { listeners: new Set(), queued: false };
    schemeStateByDoc.set(document, state);
  }
  return state;
}

function scheduleSchemeNotify(): void {
  const state = getSchemeState();
  if (!state || state.queued || state.listeners.size === 0) return;
  state.queued = true;
  queueMicrotask(() => {
    state.queued = false;
    for (const listener of [...state.listeners]) listener();
  });
}

/**
 * Subscribe to host color-scheme updates (light/dark swaps and host theme
 * class changes). Notifications coalesce to one microtask after the DOM
 * classes settle. Returns an unsubscribe callback.
 */
export function onWaColorSchemeChange(listener: () => void): () => void {
  const state = getSchemeState();
  if (!state) return () => {};
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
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

function syncWaClass(notify = false): void {
  const dark = isDarkTheme();
  // Only mutate when needed to avoid layout thrash when other observers run.
  const current = dark ? 'wa-dark' : 'wa-light';
  if (document.documentElement.classList.contains(current)) {
    if (notify) scheduleSchemeNotify();
    return;
  }
  setWaColorScheme(dark);
}

/**
 * Imperatively swap the `wa-light`/`wa-dark` class on `<html>` to match the
 * provided dark/light intent, for the VS Code webviews and the Electron
 * renderer alike.
 */
export function setWaColorScheme(dark: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const next = dark ? 'wa-dark' : 'wa-light';
  const changed = !root.classList.contains(next);
  root.classList.remove('wa-light', 'wa-dark');
  root.classList.add(next);
  if (changed) scheduleSchemeNotify();
}

export function applyInitialWaColorScheme(): void {
  if (typeof document === 'undefined') return;
  syncWaClass();
  if (observer) return;
  observer = new MutationObserver(() => syncWaClass(true));
  // Body may not exist yet if this module loads before <body> parses.
  const start = (): void => {
    if (!document.body) {
      requestAnimationFrame(start);
      return;
    }
    syncWaClass();
    observer?.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-vscode-theme-kind'],
    });
  };
  start();
  // Also react to OS-level dark-mode changes when the host hasn't set a class.
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => syncWaClass(true));
}
