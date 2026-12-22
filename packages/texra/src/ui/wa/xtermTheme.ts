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

/** The generic family when the host names no monospace font. */
const FALLBACK_FONT_FAMILY = 'monospace';

/** The editor's size when the host names none. */
const FALLBACK_FONT_SIZE = 13;

/** Terminal tokens every host defines. */
const REQUIRED_COLOR_TOKENS = [
  ['background', '--wa-color-terminal-background'],
  ['foreground', '--wa-color-terminal-foreground'],
] as const;

/** Web Awesome terminal ANSI color tokens mapped to xterm.js theme keys. */
const XTERM_ANSI_COLOR_TOKENS = [
  ['black', '--wa-color-terminal-ansi-black'],
  ['red', '--wa-color-terminal-ansi-red'],
  ['green', '--wa-color-terminal-ansi-green'],
  ['yellow', '--wa-color-terminal-ansi-yellow'],
  ['blue', '--wa-color-terminal-ansi-blue'],
  ['magenta', '--wa-color-terminal-ansi-magenta'],
  ['cyan', '--wa-color-terminal-ansi-cyan'],
  ['white', '--wa-color-terminal-ansi-white'],
  ['brightBlack', '--wa-color-terminal-ansi-bright-black'],
  ['brightRed', '--wa-color-terminal-ansi-bright-red'],
  ['brightGreen', '--wa-color-terminal-ansi-bright-green'],
  ['brightYellow', '--wa-color-terminal-ansi-bright-yellow'],
  ['brightBlue', '--wa-color-terminal-ansi-bright-blue'],
  ['brightMagenta', '--wa-color-terminal-ansi-bright-magenta'],
  ['brightCyan', '--wa-color-terminal-ansi-bright-cyan'],
  ['brightWhite', '--wa-color-terminal-ansi-bright-white'],
] as const;

interface ResolvedXtermTheme {
  readonly theme: Record<string, string>;
  readonly fontFamily: string;
  readonly fontSize: number;
}

/**
 * Read the `--wa-*` terminal tokens as `target` resolves them.
 * `reported` is the caller's record of the required tokens it already named
 * missing, so its theme refreshes do not repeat the warning.
 */
export function resolveXtermTheme(
  target: Element,
  reported: Set<string>,
): ResolvedXtermTheme {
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

  for (const [key, cssVar] of XTERM_ANSI_COLOR_TOKENS) {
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
      styles.getPropertyValue('--wa-font-family-mono').trim() ||
      FALLBACK_FONT_FAMILY,
    // xterm takes a number, so the token's pixels are read here.
    fontSize:
      Number.parseFloat(styles.getPropertyValue('--wa-editor-font-size')) ||
      FALLBACK_FONT_SIZE,
  };
}
