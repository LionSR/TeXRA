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

/**
 * The command palette has no menu entry, so its row is read here rather
 * than coming from `paletteEntries`. Sole owner of that read: the shell's
 * accelerator hints call it too, before this registry exists (a bootstrap
 * failure leaves no registry at all).
 */
export function desktopCommandPaletteShortcut(platform: OsPlatform): {
  readonly id: typeof DESKTOP_COMMAND_PALETTE_ID;
  readonly label: string;
  readonly accelerator: string;
} {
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

interface DesktopShortcutRegistryOptions {
  readonly document: Document;
  readonly actions: DesktopCommandActions;
  readonly openCommands: () => void;
  readonly platform: OsPlatform;
}

/** Installs the one desktop shortcut dispatcher over the catalog's fixed
 *  accelerators. */
export function createDesktopShortcutRegistry(
  options: DesktopShortcutRegistryOptions,
): { dispose(): void } {
  const view = options.document.defaultView;
  const { platform } = options;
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
    if (entry.id === DESKTOP_COMMAND_PALETTE_ID) {
      options.openCommands();
      return;
    }
    dispatchDesktopCommand(entry.id, options.actions);
  }

  // Let the focused editor, terminal, or form handle its own keys first.
  // In particular, Cmd/Ctrl+K can begin an editor chord and Ctrl+J is terminal
  // input; a capturing application listener would steal both.
  view?.addEventListener('keydown', handleKeydown);

  return {
    dispose(): void {
      view?.removeEventListener('keydown', handleKeydown);
    },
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
