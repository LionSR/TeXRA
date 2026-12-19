/** OSC 8 terminal hyperlinks: support detection, safe URI, and sequences. */

// Local imports - platform
import { cliEnvValue } from '@cli/runtime/platform/cliContext';

// Local imports - terminal
import { stripControlCharacters } from '@texra-ai/worldline/schemas';

import { osc } from './ansiEscapes';

/** `TERM_PROGRAM` values of emulators known to render OSC 8 hyperlinks. */
const HYPERLINK_TERM_PROGRAMS = new Set([
  'iTerm.app',
  'vscode',
  'WezTerm',
  'Hyper',
  'ghostty',
  'Tabby',
]);

/** `TERM` values of emulators known to render OSC 8 hyperlinks. */
const HYPERLINK_TERMS = new Set(['xterm-kitty', 'xterm-ghostty', 'wezterm']);

/**
 * Whether the terminal renders OSC 8 hyperlinks. OSC 8 has no DA1-style
 * capability query, so the terminal's environment names the emulators known
 * to honor it; `FORCE_HYPERLINK` overrides the guess (0/false/no/off and an
 * empty value turn it off, anything else turns it on).
 */
export function supportsTerminalHyperlinks(
  env: (key: string) => string | undefined = cliEnvValue,
): boolean {
  const force = env('FORCE_HYPERLINK');
  if (force !== undefined) {
    return !['', '0', 'false', 'no', 'off'].includes(force.toLowerCase());
  }
  if (
    env('CI') !== undefined ||
    env('NETLIFY') !== undefined ||
    env('TERM') === 'dumb'
  )
    return false;
  const termProgram = env('TERM_PROGRAM');
  if (
    (termProgram !== undefined && HYPERLINK_TERM_PROGRAMS.has(termProgram)) ||
    env('LC_TERMINAL') === 'iTerm2' ||
    env('KITTY_WINDOW_ID') !== undefined ||
    env('WT_SESSION') !== undefined
  )
    return true;
  const term = env('TERM');
  if (term !== undefined && HYPERLINK_TERMS.has(term)) return true;
  const vteVersion = env('VTE_VERSION');
  return vteVersion !== undefined && Number.parseInt(vteVersion, 10) >= 5000;
}

/**
 * The URI an OSC 8 link may carry: an absolute web or mail target with no
 * control characters, which would end the OSC string early or inject another.
 * Relative paths and other schemes stay plain text: the terminal cannot open
 * them meaningfully.
 */
export function hyperlinkUri(href: string | undefined): string | undefined {
  if (href === undefined) return undefined;
  const uri = stripControlCharacters(href).trim();
  return /^(?:https?:\/\/|mailto:)/i.test(uri) ? uri : undefined;
}

/** OSC 8 open targeting `uri`; close with {@link OSC8_LINK_CLOSE}. */
export function osc8LinkOpen(uri: string): string {
  return osc(`8;;${uri}`, 'st');
}

/** Close an OSC 8 hyperlink opened by {@link osc8LinkOpen}. */
export const OSC8_LINK_CLOSE = osc('8;;', 'st');
