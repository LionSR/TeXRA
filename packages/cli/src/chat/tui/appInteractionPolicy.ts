/** Pure foreground-surface and keyboard interaction policy for the root TUI. */

import type { Key } from 'ink';

import { isUnhandledControlInput } from '@cli/tui/inputKeys';

export const FORM_FOREGROUND_MAX_ROWS = 18;
// A bare Esc and the second key of an `Esc 1..9` chord are two
// separate keystrokes on terminals without true Meta-key detection (macOS
// Terminal.app). The window leaves room for a deliberate but unhurried
// chord, about 400 ms, before the Esc navigates back on its own.
export const ESC_CHORD_WINDOW_MS = 500;

/** Text a pending `Esc` chord resolves: a key that types, not Enter, an
 *  arrow, an editing chord or a Ctrl/Alt combination. */
export function chordTextInput(input: string, key: Key): boolean {
  return (
    input.length > 0 &&
    !key.ctrl &&
    !key.meta &&
    !key.return &&
    [...input].every((character) => !isUnhandledControlInput(character))
  );
}

export type ForegroundSurfaceKind = 'form' | 'infoPane' | 'question' | 'reader';

export function foregroundSurfaceKind({
  activeFormOpen,
  formBusy,
  infoPaneOpen,
  pendingQuestion,
  readerOpen,
}: {
  readonly activeFormOpen: boolean;
  readonly formBusy: boolean;
  readonly infoPaneOpen: boolean;
  readonly pendingQuestion: boolean;
  readonly readerOpen: boolean;
}): ForegroundSurfaceKind | undefined {
  if (pendingQuestion && formBusy) return 'question';
  if (activeFormOpen) return 'form';
  if (pendingQuestion) return 'question';
  if (infoPaneOpen) return 'infoPane';
  // Lowest precedence: the reader is a passive view, so anything that needs an
  // answer from the user takes the foreground away from it.
  return readerOpen ? 'reader' : undefined;
}
