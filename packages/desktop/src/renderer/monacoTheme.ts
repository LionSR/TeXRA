// Third-party imports
import { Predicate, Record } from 'effect';

// Local imports
import type { Theme } from '@texra/shared/ipc';
import { cssTokenColors } from '@ui/wa/cssTokenColor';
import { themeIsDark } from '@ui/wa/waColorScheme';

// Local imports - renderer
import type { MonacoModule } from './monacoLoader';

/** Strip leading `#` and alpha for Monaco token-rule `foreground` values. */
function tokenHex(hex: string | undefined): string | undefined {
  return hex?.slice(1, 7);
}

/** Replace the alpha channel of an `#rrggbbaa` color with `alphaHex` (`00`–`ff`). */
function withHexAlpha(
  hex: string | undefined,
  alphaHex: string,
): string | undefined {
  return hex ? `${hex.slice(0, 7)}${alphaHex}` : undefined;
}

/** Bridge the host palette to Monaco's editor, search, menus and suggestions. */
export function applyMonacoTheme(
  monaco: MonacoModule,
  theme: Theme,
  target: HTMLElement,
): string {
  const dark = themeIsDark(theme);
  if (theme === 'high-contrast' || theme === 'high-contrast-light') {
    const contrast = dark ? 'hc-black' : 'hc-light';
    monaco.editor.setTheme(contrast);
    return contrast;
  }
  const base = dark ? 'vs-dark' : 'vs';
  // Monaco accepts hex colors only, and reads an unparsable one as red, so a
  // token the host does not define leaves its key out: the base theme's value
  // stands.
  const color = cssTokenColors(target);
  const foreground = color('--wa-color-text-normal');
  const quiet = color('--wa-color-text-quiet');
  const surface = color('--wa-color-surface-default');
  const border = color('--color-border');
  const accent = color('--wa-color-focus');
  const selected = color('--wa-color-brand-fill-quiet');
  const menu = color('--menu-background');
  const menuBorder = color('--menu-border');
  const keyword = color('--wa-color-symbol-keyword') ?? accent;
  const stringColor = color('--wa-color-debug-string');
  const numberColor = color('--wa-color-debug-number');
  const fnColor = color('--wa-color-symbol-function');
  const typeColor = color('--wa-color-symbol-class');
  const constantColor = color('--wa-color-symbol-constant');
  const diffInserted = color('--wa-color-diff-inserted');
  const diffRemoved = color('--wa-color-diff-removed');
  const name = `texra-${base}`;
  monaco.editor.defineTheme(name, {
    base,
    inherit: true,
    rules: [
      { token: 'comment', foreground: tokenHex(quiet), fontStyle: 'italic' },
      { token: 'keyword', foreground: tokenHex(keyword) },
      { token: 'tag', foreground: tokenHex(keyword) },
      { token: 'string', foreground: tokenHex(stringColor) },
      { token: 'number', foreground: tokenHex(numberColor) },
      { token: 'type', foreground: tokenHex(typeColor) },
      { token: 'class', foreground: tokenHex(typeColor) },
      { token: 'function', foreground: tokenHex(fnColor) },
      { token: 'identifier.function', foreground: tokenHex(fnColor) },
      { token: 'constant', foreground: tokenHex(constantColor) },
      { token: 'attribute.name', foreground: tokenHex(constantColor) },
      { token: 'variable', foreground: tokenHex(foreground) },
    ],
    colors: Record.filter(
      {
        foreground,
        focusBorder: accent,
        'widget.border': menuBorder,
        'widget.shadow': color('--wa-color-surface-shadow'),
        'editor.background': surface,
        'editor.foreground': foreground,
        'editorGutter.background': surface,
        'editorLineNumber.foreground': withHexAlpha(quiet, '99'),
        'editorLineNumber.activeForeground': foreground,
        'editorCursor.foreground': accent,
        'editor.selectionBackground': color('--wa-color-editor-selection'),
        'editor.inactiveSelectionBackground': color(
          '--wa-color-editor-inactive-selection',
        ),
        'editor.lineHighlightBackground': color(
          '--wa-color-editor-line-highlight',
        ),
        'editor.lineHighlightBorder': '#00000000',
        'editorIndentGuide.background1': border,
        'editorIndentGuide.activeBackground1': withHexAlpha(quiet, '70'),
        'editorBracketMatch.background': selected,
        'editorBracketMatch.border': withHexAlpha(accent, '66'),
        'editorOverviewRuler.border': '#00000000',
        'scrollbar.shadow': '#00000000',
        'scrollbarSlider.background': withHexAlpha(quiet, '29'),
        'scrollbarSlider.hoverBackground': withHexAlpha(quiet, '47'),
        'scrollbarSlider.activeBackground': withHexAlpha(quiet, '66'),
        'diffEditor.border': border,
        'diffEditor.insertedTextBackground': diffInserted,
        'diffEditor.removedTextBackground': diffRemoved,
        'diffEditor.insertedLineBackground': diffInserted,
        'diffEditor.removedLineBackground': diffRemoved,
        'diffEditorGutter.insertedLineBackground': diffInserted,
        'diffEditorGutter.removedLineBackground': diffRemoved,
        'editor.findMatchBackground': color('--wa-color-editor-find-match'),
        'editor.findMatchHighlightBackground': color(
          '--wa-color-editor-find-match-highlight',
        ),
        'editorWidget.background': menu,
        'editorWidget.foreground': foreground,
        'editorWidget.border': menuBorder,
        'editorWidget.resizeBorder': accent,
        'editorSuggestWidget.background': menu,
        'editorSuggestWidget.border': menuBorder,
        'editorSuggestWidget.foreground': foreground,
        'editorSuggestWidget.selectedBackground': selected,
        'editorSuggestWidget.selectedForeground': foreground,
        'editorSuggestWidget.highlightForeground': accent,
        'editorHoverWidget.background': menu,
        'editorHoverWidget.foreground': foreground,
        'editorHoverWidget.border': menuBorder,
        'quickInput.background': menu,
        'quickInput.foreground': foreground,
        'quickInputTitle.background': menu,
        'quickInputList.focusBackground': selected,
        'quickInputList.focusForeground': foreground,
        'quickInputList.focusIconForeground': foreground,
        'quickInputList.focusHighlightForeground': accent,
        'input.background': color('--wa-form-control-background-color'),
        'input.foreground': foreground,
        'input.border': color('--wa-form-control-border-color'),
        'input.placeholderForeground': quiet,
        'inputOption.activeBackground': selected,
        'inputOption.activeBorder': accent,
        'inputOption.activeForeground': foreground,
        'list.focusBackground': selected,
        'list.focusForeground': foreground,
        'list.activeSelectionBackground': selected,
        'list.activeSelectionForeground': foreground,
        'list.inactiveSelectionBackground': selected,
        'list.hoverBackground': color('--surface-hover'),
        'list.highlightForeground': accent,
        'list.focusOutline': '#00000000',
        'menu.background': menu,
        'menu.foreground': foreground,
        'menu.border': menuBorder,
        'menu.selectionBackground': selected,
        'menu.selectionForeground': foreground,
        'menu.separatorBackground': border,
        'keybindingLabel.background': color('--wa-color-surface-lowered'),
        'keybindingLabel.foreground': quiet,
        'keybindingLabel.border': border,
        'keybindingLabel.bottomBorder': border,
      },
      Predicate.isNotUndefined,
    ),
  });
  monaco.editor.setTheme(name);
  return name;
}
