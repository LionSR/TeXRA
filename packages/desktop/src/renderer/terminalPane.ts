// Interactive terminal pane (xterm.js front end over a main-process pty).
//
// xterm.js was already a dependency, used read-only by progressView's
// TerminalOutput to replay captured agent output. This pane is the interactive
// counterpart: keystrokes go to a real pty, so the user can run builds, git, or
// `lake` without leaving the app.
//
// Sizing note: xterm cannot measure a `display:none` container, so `fit()` must
// run after the pane becomes visible, not when the session starts. The dock
// calls activate() on each layout of a visible terminal.

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { render } from 'lit';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { resolveXtermTheme, xtermStyles } from '@ui/wa/xtermTheme';

/** xterm takes a numeric font size: the desktop chrome's computed size, so
 *  the terminal follows the CSS type scale instead of a separate number. */
function chromeFontSize(): number {
  const fontSize = Number.parseFloat(getComputedStyle(document.body).fontSize);
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
}

interface TerminalPaneCallbacks {
  /** Requests a pty for `sessionId` at the measured geometry. */
  start(sessionId: string, cols: number, rows: number): void;
  sendInput(sessionId: string, data: string): void;
  resize(sessionId: string, cols: number, rows: number): void;
  close(sessionId: string): void;
}

interface TerminalPane {
  elementFor(sessionId: string): HTMLElement;
  /**
   * Re-fits `sessionId`, creating its terminal and pty on first use, without
   * moving keyboard focus. A terminal with no layout box is skipped unless
   * `background`, which starts its pty while the project is not shown.
   */
  activate(sessionId: string, background: boolean): void;
  /** Types `input` at a tab whose shell has not been asked for yet: it is
   *  sent when the shell starts, before anything the user types. */
  holdInput(sessionId: string, input: string): void;
  /** Feeds pty output into the matching terminal. */
  write(sessionId: string, data: string): void;
  /** Reports process exit in-band so the pane doesn't look merely idle,
   *  and offers a restart that starts a new shell in the same tab. */
  reportExit(sessionId: string, exitCode: number): void;
  /** Reports a shell that failed to start, and offers Restart as an exit
   *  does. */
  reportError(sessionId: string, message: string): void;
  /** Re-reads the colors from the document after the host theme changed;
   *  an open terminal would otherwise keep the palette it was created in. */
  refreshTheme(): void;
  dispose(sessionId: string): void;
}

interface TerminalSession {
  readonly terminal: Terminal;
  readonly fitAddon: FitAddon;
  readonly host: HTMLElement;
  /** Holds the Restart button while the shell has exited; empty otherwise. */
  readonly exitActions: HTMLElement;
  /** Where the tab's shell stands. `waiting` is before the pane asked for
   *  one: the main process keeps input only for a shell it was asked to
   *  start, so the pane holds what is typed until then. */
  shell:
    | { readonly state: 'waiting'; heldInput: string }
    | { readonly state: 'running' }
    | { readonly state: 'exited' };
}

/**
 * xterm ships its CSS as a stylesheet rather than shadow-scoped styles. The
 * panes render in the light DOM, so the renderer's entry injects the kit's
 * copy of it once, at document level.
 */
export function injectXtermStyles(): void {
  const style = document.createElement('style');
  style.dataset.texraXterm = 'true';
  style.textContent = xtermStyles;
  document.head.append(style);
}

export function createTerminalPane(
  callbacks: TerminalPaneCallbacks,
): TerminalPane {
  const sessions = new Map<string, TerminalSession>();
  /** Theme tokens this pane already reported missing. */
  const reportedTokens = new Set<string>();

  function createSession(sessionId: string): TerminalSession {
    const host = document.createElement('div');
    host.className = 'desktop-terminal-surface';

    const { theme, fontFamily } = resolveXtermTheme(
      document.body,
      reportedTokens,
    );
    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: true,
      fontFamily,
      fontSize: chromeFontSize(),
      // Build logs and test output are long; a shallow buffer would discard the
      // beginning of exactly the runs users need to read.
      scrollback: 10_000,
      // Pty output is canvas-only without this; screen reader mode exposes the
      // buffer (including the in-band exit/error lines) as text.
      screenReaderMode: true,
      theme,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);

    terminal.onData((data) => {
      // Nothing reads what is typed at a shell that has exited.
      if (session.shell.state === 'running')
        callbacks.sendInput(sessionId, data);
      else if (session.shell.state === 'waiting')
        session.shell.heldInput += data;
    });
    terminal.onResize(({ cols, rows }) => {
      if (session.shell.state === 'running')
        callbacks.resize(sessionId, cols, rows);
    });

    const exitActions = document.createElement('div');
    exitActions.className = 'desktop-terminal-exit-actions';
    host.append(exitActions);

    const session: TerminalSession = {
      terminal,
      fitAddon,
      host,
      exitActions,
      shell: { state: 'waiting', heldInput: '' },
    };
    sessions.set(sessionId, session);
    return session;
  }

  /** Measure once. The shell starts with the screen's grid and follows
   *  its resizes, including when a dock briefly shrinks to a few pixels. */
  function activate(sessionId: string, background: boolean): void {
    const session = sessions.get(sessionId) ?? createSession(sessionId);
    const { host, terminal, shell } = session;
    if (host.clientWidth && host.clientHeight) {
      const size = session.fitAddon.proposeDimensions();
      if (size && Number.isFinite(size.cols) && Number.isFinite(size.rows)) {
        const cols = Math.max(size.cols, 20);
        const rows = Math.max(size.rows, 5);
        if (cols !== terminal.cols || rows !== terminal.rows)
          terminal.resize(cols, rows);
      }
    } else if (!background) return;

    // Hidden background commands keep the last grid (initially 80 by 24).
    if (shell.state !== 'waiting') return;
    session.shell = { state: 'running' };
    callbacks.start(sessionId, terminal.cols, terminal.rows);
    if (shell.heldInput) callbacks.sendInput(sessionId, shell.heldInput);
  }

  /** Mark a session's shell gone (it exited, or never started) and offer
   *  to start a new one in the same tab. */
  function offerRestart(sessionId: string, session: TerminalSession): void {
    session.shell = { state: 'exited' };
    render(
      renderLabeledActionButton({
        icon: ACTION_ICON.retry,
        text: 'Restart',
        kind: 'secondary',
        onClick: () => restart(sessionId, session),
      }),
      session.exitActions,
    );
  }

  /** Start a new shell for an exited session, below its old output. */
  function restart(sessionId: string, session: TerminalSession): void {
    session.shell = { state: 'waiting', heldInput: '' };
    render(null, session.exitActions);
    activate(sessionId, false);
    session.terminal.focus();
  }

  function disposeSession(sessionId: string): void {
    const session = sessions.get(sessionId);
    if (!session) return;
    callbacks.close(sessionId);
    session.terminal.dispose();
    session.host.remove();
    sessions.delete(sessionId);
  }

  return {
    elementFor(sessionId) {
      return (sessions.get(sessionId) ?? createSession(sessionId)).host;
    },

    refreshTheme() {
      if (!sessions.size) return;
      const { theme } = resolveXtermTheme(document.body, reportedTokens);
      for (const { terminal } of sessions.values())
        terminal.options.theme = theme;
    },

    activate,

    holdInput(sessionId, input) {
      const { shell } = sessions.get(sessionId) ?? createSession(sessionId);
      if (shell.state === 'waiting') shell.heldInput += input;
    },

    write(sessionId, data) {
      sessions.get(sessionId)?.terminal.write(data);
    },

    reportExit(sessionId, exitCode) {
      const session = sessions.get(sessionId);
      if (!session || session.shell.state === 'exited') return;
      // Written into the buffer rather than shown as a toast: it belongs with
      // the output it terminates.
      session.terminal.write(
        `\r\n\u001b[90m[process exited with code ${exitCode}]\u001b[0m\r\n`,
      );
      offerRestart(sessionId, session);
    },

    reportError(sessionId, message) {
      // A start that fails after the tab closed reports into nothing: the
      // tab is gone, and a terminal created here would never be disposed.
      const session = sessions.get(sessionId);
      if (!session) return;
      session.terminal.write(`\r\n\u001b[31m${message}\u001b[0m\r\n`);
      // The error is a start that failed, so no shell runs: offer another.
      offerRestart(sessionId, session);
    },

    dispose: disposeSession,
  };
}
