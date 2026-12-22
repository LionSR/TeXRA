// Local imports - platform
import { cliEnvValue } from '@cli/runtime/platform/cliContext';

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
export function supportsTerminalHyperlinks(): boolean {
  const force = cliEnvValue('FORCE_HYPERLINK');
  if (force !== undefined) {
    return !['', '0', 'false', 'no', 'off'].includes(
      force.trim().toLowerCase(),
    );
  }
  if (cliEnvValue('CI') !== undefined || cliEnvValue('NETLIFY') !== undefined)
    return false;
  const term = cliEnvValue('TERM');
  if (term === 'dumb') return false;
  const termProgram = cliEnvValue('TERM_PROGRAM');
  if (
    (termProgram !== undefined && HYPERLINK_TERM_PROGRAMS.has(termProgram)) ||
    cliEnvValue('LC_TERMINAL') === 'iTerm2' ||
    cliEnvValue('KITTY_WINDOW_ID') !== undefined ||
    cliEnvValue('WT_SESSION') !== undefined ||
    (term !== undefined && HYPERLINK_TERMS.has(term))
  )
    return true;
  const vteVersion = cliEnvValue('VTE_VERSION');
  return vteVersion !== undefined && Number.parseInt(vteVersion, 10) >= 5000;
}
