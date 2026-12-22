import { macChord } from '@texra/shared/commands/catalog';
import type { OsPlatform } from '@texra/shared/osPlatform';

/** A catalog keybinding as `platform` presses it, in the catalog's own
 *  tokens (`cmd+shift+k`). */
export function platformChord(
  keybinding: string,
  platform: OsPlatform,
): string {
  return platform === 'darwin' ? macChord(keybinding) : keybinding;
}

// Each modifier's [mac symbol, label elsewhere].
const MODIFIER_LABELS: Record<string, readonly [mac: string, nonMac: string]> =
  {
    cmd: ['⌘', 'Cmd'],
    ctrl: ['⌃', 'Ctrl'],
    alt: ['⌥', 'Alt'],
    option: ['⌥', 'Alt'],
    shift: ['⇧', 'Shift'],
  };

/** A {@link platformChord} as a menu shows it: `⌘K`, `Ctrl+K`. */
export function formatDesktopAccelerator(
  chord: string | undefined,
  platform: OsPlatform,
): string | undefined {
  const isMac = platform === 'darwin';
  return chord
    ?.split('+')
    .map((key) => MODIFIER_LABELS[key]?.[isMac ? 0 : 1] ?? key.toUpperCase())
    .join(isMac ? '' : '+');
}
