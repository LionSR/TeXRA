import { styleText } from 'node:util';

/**
 * Semantic style vocabulary for the CLI's plain-text (non-Ink) output. Built
 * on {@link colorer} so every styled surface shares one color path and one gate.
 *
 * The gate is a per-stream color boolean from `CliContext`:
 * `stdoutColorEnabled` for stdout-bound output (e.g. `doctor`'s success
 * report), `stderrColorEnabled` for stderr-bound output
 * (progress, update checker). Both are computed in `readCliAmbientState`
 * honoring TTY, `NO_COLOR`,
 * `FORCE_COLOR`, `TERM=dumb`, and `--no-color`. When the gate is false,
 * {@link colorer} hands back the identity function, so call
 * sites never branch on color themselves — they always go through the same
 * helper and stay consistent with each other and with the Ink TUI / markdown
 * renderer.
 */
export interface CliStyle {
  /** Passing/healthy state — green. */
  success(text: string): string;
  /** Cautionary state — yellow. */
  warn(text: string): string;
  /** Failing/error state — red. */
  error(text: string): string;
  /** Draw the eye to a value — bold. */
  emphasis(text: string): string;
  /** De-emphasize secondary detail (hints, separators) — dim. */
  muted(text: string): string;
  /** A shell command the user can copy/run — cyan. */
  command(text: string): string;
}

/**
 * Node's `styleText` in `format` when color is on, else the text as is. The
 * caller's gate has already decided color for its stream, so `styleText`'s
 * own stream check is off.
 */
export function colorer(
  format: Parameters<typeof styleText>[0],
  colorEnabled: boolean,
): (text: string) => string {
  return colorEnabled
    ? (text) => styleText(format, text, { validateStream: false })
    : (text) => text;
}

export function createCliStyle(colorEnabled: boolean): CliStyle {
  return {
    success: colorer('green', colorEnabled),
    warn: colorer('yellow', colorEnabled),
    error: colorer('red', colorEnabled),
    emphasis: colorer('bold', colorEnabled),
    muted: colorer('dim', colorEnabled),
    command: colorer('cyan', colorEnabled),
  };
}
