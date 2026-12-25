import process from 'node:process';

export function defaultShortcutModifierLabel(): string {
  return process.platform === 'darwin' ? 'Esc' : 'Alt';
}

/** The stream-focus chord as `/help` names it: `Alt-1..9`, or `Esc 1..9`
 *  on macOS. */
export function focusChordLabel(): string {
  const modifier = defaultShortcutModifierLabel();
  return `${modifier}${modifier === 'Esc' ? ' ' : '-'}1..9`;
}
