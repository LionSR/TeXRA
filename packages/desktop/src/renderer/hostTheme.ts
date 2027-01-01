import type { Theme } from '@texra/shared/ipc';
import {
  setWaColorScheme,
  THEME_CLASSES,
  themeIsDark,
} from '@ui/wa/waColorScheme';

/** Writes the theme signals VS Code puts on its own webviews' body, which the
 *  shared UI reads on both hosts. */
export function applyHostBodyTheme(theme: Theme): void {
  const body = document.body;
  body.classList.remove(...THEME_CLASSES);
  body.classList.add(`vscode-${theme}`);
  body.dataset.vscodeThemeKind = `vscode-${theme}`;
  setWaColorScheme(themeIsDark(theme));
}
