/** OSC 8 terminal hyperlinks: support detection, safe URI, and sequences. */

// Local imports - platform
import { cliEnvValue } from '@cli/runtime/platform/cliContext';

// Local imports - terminal
import { stripControlCharacters } from '@texra-ai/worldline/schemas';

import { osc } from './ansiEscapes';

const HYPERLINK_ENV_KEYS = [
  'FORCE_HYPERLINK',
  'CI',
  'NETLIFY',
  'TERM',
  'TERM_PROGRAM',
  'LC_TERMINAL',
  'KITTY_WINDOW_ID',
  'WT_SESSION',
  'VTE_VERSION',
] as const;

function readHyperlinkEnv(): Readonly<Record<string, string | undefined>> {
  const env: Record<string, string | undefined> = {};
  for (const key of HYPERLINK_ENV_KEYS) {
    const value = cliEnvValue(key);
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/**
 * Whether the terminal renders OSC 8 hyperlinks. OSC 8 has no DA1-style
 * capability query, so the terminal's environment names the emulators known
 * to honor it; `FORCE_HYPERLINK` overrides the guess (0/false/no/off and an
 * empty value turn it off, anything else turns it on).
 */
export function supportsTerminalHyperlinks(
  env: Readonly<Record<string, string | undefined>> = readHyperlinkEnv(),
): boolean {
  const force = env.FORCE_HYPERLINK;
  if (force !== undefined) {
    return !['', '0', 'false', 'no', 'off'].includes(force.toLowerCase());
  }
  if (env.CI || env.NETLIFY || env.TERM === 'dumb') return false;
  if (
    env.TERM_PROGRAM === 'iTerm.app' ||
    env.TERM_PROGRAM === 'vscode' ||
    env.TERM_PROGRAM === 'WezTerm' ||
    env.TERM_PROGRAM === 'Hyper' ||
    env.TERM_PROGRAM === 'ghostty' ||
    env.TERM_PROGRAM === 'Tabby' ||
    env.LC_TERMINAL === 'iTerm2'
  )
    return true;
  if (env.KITTY_WINDOW_ID !== undefined || env.WT_SESSION !== undefined)
    return true;
  const term = env.TERM ?? '';
  if (term === 'xterm-kitty' || term === 'xterm-ghostty' || term === 'wezterm')
    return true;
  if (env.VTE_VERSION !== undefined)
    return Number.parseInt(env.VTE_VERSION, 10) >= 5000;
  return false;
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
