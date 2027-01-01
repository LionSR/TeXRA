/**
 * Resolve an xterm.js theme from Web Awesome CSS tokens on a host element.
 * Extension and desktop both call this with their own DOM target so the
 * terminal matches the active theme instead of a second hardcoded palette.
 *
 * Every host defines the terminal background and foreground (the trace
 * viewer through the desktop's bridge). An empty one means the host maps it
 * to a variable it never injects: a host bug, named once per terminal, with
 * no colour invented in its place (xterm keeps its own default for that key).
 *
 * Each token is resolved by `cssTokenColors`, the one reading of a theme
 * token as a paintable colour that Monaco's theme uses too.
 */

// Third-party imports
import { String as Str } from 'effect';
import xtermCss from '@xterm/xterm/css/xterm.css?inline';

// Local imports - toolkit
import { cssTokenColors } from '@ui/wa/cssTokenColor';

/**
 * xterm's stylesheet, with its viewport painted the terminal background.
 * xterm paints the viewport from that stylesheet's `#000` whatever the theme,
 * and the viewport shows wherever the terminal's box is taller than its rows
 * (before the first fit, below the last row): a black band in a light theme.
 */
export const xtermStyles = `${xtermCss}
.xterm .xterm-viewport {
  background-color: var(--wa-color-terminal-background);
}`;

/** Terminal tokens every host defines. */
const REQUIRED_COLOR_TOKENS = [
  ['background', '--wa-color-terminal-background'],
  ['foreground', '--wa-color-terminal-foreground'],
] as const;

/** xterm.js's 16 ANSI theme keys, each with its Web Awesome token. */
const ANSI_COLOR_TOKENS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
].flatMap((name) => [
  [name, `--wa-color-terminal-ansi-${name}`] as const,
  [
    `bright${Str.capitalize(name)}`,
    `--wa-color-terminal-ansi-bright-${name}`,
  ] as const,
]);

/**
 * Read the `--wa-*` terminal tokens as `target` resolves them.
 * `reported` is the caller's record of the required tokens it already named
 * missing, so its theme refreshes do not repeat the warning.
 */
export function resolveXtermTheme(
  target: Element,
  reported: Set<string>,
): {
  readonly theme: Record<string, string>;
  readonly fontFamily: string;
  readonly fontSize: number;
} {
  const color = cssTokenColors(target);

  const theme: Record<string, string> = {};
  for (const [key, cssVar] of REQUIRED_COLOR_TOKENS) {
    const value = color(cssVar);
    if (value) theme[key] = value;
    else if (!reported.has(cssVar)) {
      reported.add(cssVar);
      console.warn(
        `[xtermTheme] ${cssVar} did not resolve: the host maps it to a variable it never injected. The terminal keeps xterm's default ${key}.`,
      );
    }
  }

  for (const [key, cssVar] of ANSI_COLOR_TOKENS) {
    const value = color(cssVar);
    if (value) theme[key] = value;
  }

  // A host that names no cursor colour gets the text colour, as xterm's own
  // default does.
  const cursor = color('--wa-color-terminal-cursor') ?? theme.foreground;
  if (cursor) theme.cursor = cursor;

  const selectionBackground = color('--wa-color-terminal-selection-bg');
  if (selectionBackground) theme.selectionBackground = selectionBackground;

  const styles = getComputedStyle(target);
  return {
    theme,
    fontFamily:
      styles.getPropertyValue('--wa-font-family-mono').trim() || 'monospace',
    // xterm takes a number, so the token's pixels are read here.
    fontSize:
      Number.parseFloat(styles.getPropertyValue('--wa-editor-font-size')) || 13,
  };
}
