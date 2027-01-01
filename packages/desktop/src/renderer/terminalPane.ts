// The dock calls activate() on each layout of a visible terminal.
// A hidden tab can start a background command before its first measurement.

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { render } from 'lit';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { resolveXtermTheme, xtermStyles } from '@ui/wa/xtermTheme';
import {
  DESKTOP_WORKSPACE_COMMANDS,
  type DesktopWorkspaceRequest,
} from '../shared/desktopWorkspaceMessages';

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

/** The panes render in the light DOM, so the kit's copy of xterm's stylesheet
 *  is added to the document once. */
export function injectXtermStyles(): void {
  const style = document.createElement('style');
  style.dataset.texraXterm = 'true';
  style.textContent = xtermStyles;
  document.head.append(style);
}

/** A project's terminals. `send` carries a request to their shells. */
export function createTerminalPane(
  send: (request: DesktopWorkspaceRequest) => void,
) {
  const sessions = new Map<string, TerminalSession>();
  /** Theme tokens this pane already reported missing. */
  const reportedTokens = new Set<string>();

  function createSession(sessionId: string): TerminalSession {
    const host = document.createElement('div');
    host.className = 'desktop-terminal-surface';

    const { theme, fontFamily, fontSize } = resolveXtermTheme(
      document.body,
      reportedTokens,
    );
    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: true,
      fontFamily,
      fontSize,
      scrollback: 10_000,
      // Without it the output is only on a canvas.
      screenReaderMode: true,
      theme,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);

    terminal.onData((data) => {
      // Nothing reads what is typed at a shell that has exited.
      if (session.shell.state === 'running')
        send({
          command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT,
          sessionId,
          data,
        });
      else if (session.shell.state === 'waiting')
        session.shell.heldInput += data;
    });
    terminal.onResize(({ cols, rows }) => {
      if (session.shell.state === 'running')
        send({
          command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_RESIZE,
          sessionId,
          cols,
          rows,
        });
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

  /**
   * Fits `sessionId` to its layout box, creating its terminal and shell on
   * first use, without moving the focus. With no box it does nothing, unless
   * `background`: that starts a shell while the project is not shown. The
   * grid keeps a minimum for a dock that briefly shrinks to a few pixels.
   */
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
    send({
      command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_START,
      sessionId,
      cols: terminal.cols,
      rows: terminal.rows,
    });
    if (shell.heldInput)
      send({
        command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT,
        sessionId,
        data: shell.heldInput,
      });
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
        // The new shell runs below the old one's output.
        onClick: () => {
          session.shell = { state: 'waiting', heldInput: '' };
          render(null, session.exitActions);
          activate(sessionId, false);
          session.terminal.focus();
        },
      }),
      session.exitActions,
    );
  }

  return {
    elementFor(sessionId: string): HTMLElement {
      return (sessions.get(sessionId) ?? createSession(sessionId)).host;
    },

    /** Repaints open terminals after the theme changed. */
    refreshTheme(): void {
      if (!sessions.size) return;
      const { theme } = resolveXtermTheme(document.body, reportedTokens);
      for (const { terminal } of sessions.values())
        terminal.options.theme = theme;
    },

    activate,

    /** Types `input` at a tab whose shell has not started: it is sent when
     *  the shell starts, before anything the user types. */
    holdInput(sessionId: string, input: string): void {
      const { shell } = sessions.get(sessionId) ?? createSession(sessionId);
      if (shell.state === 'waiting') shell.heldInput += input;
    },

    write(sessionId: string, data: string): void {
      sessions.get(sessionId)?.terminal.write(data);
    },

    reportExit(sessionId: string, exitCode: number): void {
      const session = sessions.get(sessionId);
      if (!session || session.shell.state === 'exited') return;
      session.terminal.write(
        `\r\n\u001b[90m[process exited with code ${exitCode}]\u001b[0m\r\n`,
      );
      offerRestart(sessionId, session);
    },

    /** The shell failed to start. */
    reportError(sessionId: string, message: string): void {
      const session = sessions.get(sessionId);
      if (!session) return;
      session.terminal.write(`\r\n\u001b[31m${message}\u001b[0m\r\n`);
      offerRestart(sessionId, session);
    },

    dispose(sessionId: string): void {
      const session = sessions.get(sessionId);
      if (!session) return;
      send({ command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_CLOSE, sessionId });
      session.terminal.dispose();
      session.host.remove();
      sessions.delete(sessionId);
    },
  };
}
