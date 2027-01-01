import { latinKey } from '@ui/wa/keyActivation';
import { platformChord } from '../shared/accelerators';
import type { OsPlatform } from '@texra/shared/osPlatform';
import {
  DESKTOP_COMMAND_PALETTE_ID,
  desktopCommandEntry,
  dispatchDesktopCommand,
  paletteEntries,
  type DesktopCommandActions,
} from '../shared/desktopCommandSurface';

/** The command palette's own shortcut: `paletteEntries` does not list it. */
export function desktopCommandPaletteShortcut(platform: OsPlatform) {
  const entry = desktopCommandEntry(DESKTOP_COMMAND_PALETTE_ID);
  if (!entry.keybinding) {
    throw new Error(`No shortcut for ${DESKTOP_COMMAND_PALETTE_ID}`);
  }
  return {
    id: DESKTOP_COMMAND_PALETTE_ID,
    label: entry.shortTitle ?? entry.title,
    accelerator: platformChord(entry.keybinding, platform),
  };
}

/** Installs the one desktop shortcut dispatcher over the catalog's fixed
 *  accelerators. */
export function createDesktopShortcutRegistry({
  actions,
  openCommands,
  platform,
}: {
  readonly actions: DesktopCommandActions;
  readonly openCommands: () => void;
  readonly platform: OsPlatform;
}): { dispose(): void } {
  const entries = [
    desktopCommandPaletteShortcut(platform),
    ...paletteEntries(platform),
  ];

  function handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const chord = keyboardEventChord(event, platform);
    const entry = entries.find((candidate) => candidate.accelerator === chord);
    if (!entry) return;

    event.preventDefault();
    event.stopPropagation();
    if (entry.id === DESKTOP_COMMAND_PALETTE_ID) openCommands();
    else dispatchDesktopCommand(entry.id, actions);
  }

  // Not capturing: the focused editor, terminal or form handles its keys first.
  window.addEventListener('keydown', handleKeydown);
  return {
    dispose: () => window.removeEventListener('keydown', handleKeydown),
  };
}

/** The keys an event holds, in the catalog's tokens and their order. */
function keyboardEventChord(
  event: KeyboardEvent,
  platform: OsPlatform,
): string {
  const isMac = platform === 'darwin';
  return [
    event.metaKey && (isMac ? 'cmd' : 'meta'),
    event.ctrlKey && 'ctrl',
    event.altKey && (isMac ? 'option' : 'alt'),
    event.shiftKey && 'shift',
    latinKey(event).toLowerCase(),
  ]
    .filter(Boolean)
    .join('+');
}
