// Terminal-safe Unicode glyphs shared across the Ink TUI. Font Awesome (the
// webview/desktop icon set) is not available in a terminal, so the TUI renders
// these single-column glyphs directly. They are intentionally plain, stable
// codepoints — NOT the `figures` package, whose `pointer`/`tick` resolve to
// `❯`/`✔` and would change the established look.
//
// Centralized here so every list/select/prompt uses the same marker instead of
// re-declaring the literal in each component.

/** Focused-row marker for selects, palettes, pickers, and prompts. */
export const POINTER = '›';

/** Active/checked marker for selectable values. */
export const TICK = '✓';

/** Generated-token marker, prefixed to a compact token count (`↓1.2k`). */
export const TOKENS_GENERATED = '↓';

/** Status dot for tool rows and subagent rows. */
export const STATUS_DOT = '●';

/** The TeXRA mark in one character: the sun, the sign that writes the name
 *  Ra. The web views draw the falcon as `TEXRA_MARK_SVG`. */
export const TEXRA_SUN = '☉';

/** The mark and the name, as the session header prints them. */
export const TEXRA_WORDMARK = `${TEXRA_SUN} TeXRA`;

/** Heads a script's section, in the call list and the headless output. */
export const SECTION_MARK = '◆';

/** The warning tone's marker (`TONE_PAINT`). */
export const WARNING = '⚠';

/** Terminal-failure marker; the ✗/✓ counterpart to TICK. */
export const CROSS = '✗';

/** Work deliberately not done: a user skip or a task the run never reached. */
export const SKIP_CIRCLE = '⊘';

/** Hollow dot: a step queued but not started. */
export const HOLLOW_DOT = '○';

/** A script call whose result was reused from an earlier run. */
export const REUSED = '↺';

/** Unordered list item marker, also a neutral static-row bullet. */
export const LIST_BULLET = '•';

/** Blockquote gutter, repeated per nesting level (trailing space included). */
export const QUOTE_BAR = '│ ';

/** Horizontal rule segment. */
export const RULE = '─';

/** Text caret drawn in place of reverse video when color is off. */
export const GLYPH_CARET = '▏';

/** The terminal title's spinner while a run works. The TUI's ASCII spin
 *  cycle reads as stray punctuation once a frame stands alone in a tab title
 *  (a `-` is indistinguishable from a separator), so the title spins through
 *  braille dots instead. Quarter-turn steps, because the shared clock ticks
 *  at 1 Hz and a ten-frame cycle would crawl. */
export const TITLE_SPINNER_FRAMES = Object.freeze([
  '⠋',
  '⠹',
  '⠴',
  '⠦',
] as const);

/** Disclosure markers for a collapsible tree row. */
export const EXPANDED = '▾';
export const COLLAPSED = '▸';

/** Transcript row prefixes (trailing space included for the gutter). User rows
 *  (and the default fallback) reuse the same chevron as selects (POINTER) so the
 *  look stays consistent; error rows use a bang. Assistant rows carry no prefix
 *  — they render as plain Markdown; local notices lead with a dim chevron so
 *  they cannot pass for them. */
export const USER_ENTRY_PREFIX = `${POINTER} `;
export const ERROR_ENTRY_PREFIX = '! ';
/** Local notice rows (a slash command's result): dim, never model text. */
export const NOTICE_ENTRY_PREFIX = '» ';

/** What opens a tool-output block: the corner glyph and its gutter space. */
export const TOOL_OUTPUT_PREFIX = '⎿ ';

/** The blank gutter under a row prefix, for the rows that continue it. */
export function hangingIndent(prefix: string): string {
  return ' '.repeat(prefix.length);
}
