import { writeSync } from 'node:fs';

// Undo exactly the input/display modes the TUI turns on: the kitty keyboard
// stack (<u), bracketed paste (2004), and cursor visibility (25h). The TUI
// deliberately never enters the alternate screen (?1049h is never sent), so it
// must NOT emit ?1049l here: terminals that honor rmcup restore the primary
// screen grid to the snapshot from the last smcup, which, with no smcup this
// session, is a stale grid that wipes whatever was just printed at the bottom
// (notably the "texra resume …" hint). tmux masks this by ignoring an unmatched
// rmcup; Ghostty/iTerm2/Terminal.app do not.
const RESET_TERMINAL_MODES = '\x1b[<u\x1b[?2004l\x1b[?25h';

// The terminal may be gone (exit paths, a suspend, a closed window) and no
// caller can surface a failed write usefully, so every terminal-control write
// is best-effort. Synchronous, so it also works from the process `exit` hook.
export function writeTerminalSequence(sequence: string): void {
  try {
    writeSync(1, sequence);
  } catch {
    // Nothing to do.
  }
}

/**
 * Hold the terminal state the TUI changes, until the returned release: it
 * shows the idle title, then resets the modes, synchronously and once. It is
 * also the last-resort `exit` hook: an uncaught exception or a stray
 * `process.exit` must not strand the user's shell with kitty keyboard or
 * bracketed paste on and the cursor hidden. A job-control stop is Ink's
 * `suspendTerminal` (`App`).
 */
export function acquireTuiTerminal(showIdleTitle: () => void): () => void {
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    process.off('exit', release);
    showIdleTitle();
    writeTerminalSequence(RESET_TERMINAL_MODES);
  };
  process.on('exit', release);
  return release;
}
