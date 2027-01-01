// The pseudo-terminals behind the desktop's terminal tabs. node-pty is a native
// module, loaded by the first terminal: where it is missing, a terminal says
// so and the app still starts.

import { chmodSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Effect, Record } from 'effect';
import type { IPty } from 'node-pty';
import type { ProcessServices } from '@texra-ai/worldline/host';
import type { HostFailed } from '@texra/hosts/uiHosts';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';
import {
  IS_WINDOWS,
  userShell,
  withCommandDirs,
} from '@texra-ai/worldline/node';
import {
  DESKTOP_WORKSPACE_COMMANDS,
  type DesktopWorkspaceInboundMessage,
  type DesktopWorkspaceReply,
} from '../shared/desktopWorkspaceMessages.js';

interface PtySessionHandle {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  dispose(): void;
}

/** A terminal's shell could not be started: the native PTY module would not
 *  load, or it could not spawn the shell. */
const ptyStartFailed = (cause: unknown) => hostFailed('ptyHost.create', cause);

/** The shell where nothing names the person's own. */
const DEFAULT_SHELL = IS_WINDOWS ? 'powershell.exe' : '/bin/sh';

/** The pty's environment, without the variables that make a child process
 *  take itself for the Electron app. */
function ptyEnvironment(): Effect.Effect<Record<string, string>> {
  const env: Record<string, string> = Record.filter(
    process.env,
    (value, key): value is string =>
      value !== undefined &&
      key !== 'ELECTRON_RUN_AS_NODE' &&
      key !== 'ELECTRON_RENDERER_URL',
  );
  env.TERM = 'xterm-256color';
  // An app the OS launched has a PATH without the folders (Homebrew's, say)
  // of the very commands TeXRA tells the user to run.
  return withCommandDirs(env);
}

/**
 * Restores the executable bit node-pty's published package leaves off its macOS
 * `spawn-helper`, without which every spawn fails. This is for a development
 * checkout: `scripts/afterPack.mjs` sets it in a packaged app.
 */
function ensureSpawnHelperExecutable(): void {
  if (IS_WINDOWS) return;
  try {
    const require_ = createRequire(import.meta.url);
    const packageRoot = dirname(require_.resolve('node-pty/package.json'));
    const helper = join(
      packageRoot,
      'prebuilds',
      `${process.platform}-${process.arch}`,
      'spawn-helper',
    );
    const mode = statSync(helper).mode;
    if ((mode & 0o111) !== 0o111) chmodSync(helper, mode | 0o111);
  } catch {
    // The spawn that follows fails with its own error, shown in the terminal.
  }
}

export function createDesktopPtyHost(options: {
  /** Working directory of every shell. */
  readonly cwd: string;
  /** Sends a terminal's output, exit or start failure to the renderer. */
  post(message: DesktopWorkspaceReply): void;
  onError(error: unknown): void;
}) {
  const sessions = new Map<string, PtySessionHandle>();

  /** Starts a shell. One whose tab closed meanwhile starts nothing and is no
   *  failure. */
  const start = (
    id: string,
    cols: number,
    rows: number,
  ): Effect.Effect<void, HostFailed> =>
    Effect.suspend(() => {
      if (sessions.has(id)) return Effect.void;

      // In the map before the native module loads: a close that lands
      // meanwhile finds the handle, and no shell starts for a tab that is
      // gone. Input typed before the shell exists is held for it.
      let child: IPty | undefined;
      let disposed = false;
      let size = { cols, rows };
      const heldInput: string[] = [];
      const handle: PtySessionHandle = {
        write: (data) => {
          if (child) child.write(data);
          else heldInput.push(data);
        },
        resize: (nextCols, nextRows) => {
          if (!child) {
            size = { cols: nextCols, rows: nextRows };
            return;
          }
          try {
            child.resize(nextCols, nextRows);
          } catch (error) {
            // Resizing a pty whose process already exited throws.
            options.onError(error);
          }
        },
        dispose: () => {
          disposed = true;
          if (sessions.get(id) === handle) sessions.delete(id);
          if (!child) return;
          try {
            child.kill();
          } catch (error) {
            options.onError(error);
          }
        },
      };
      sessions.set(id, handle);
      // A failure gives the id back, so a later start spawns again. The start
      // is uninterruptible, so no handle is left that no shell backs.
      return Effect.tryPromise({
        try: () => import('node-pty'),
        catch: ptyStartFailed,
      }).pipe(
        Effect.flatMap((pty) => {
          ensureSpawnHelperExecutable();
          if (disposed) return Effect.undefined;
          return Effect.flatMap(
            Effect.all([userShell, ptyEnvironment()]),
            ([shell, env]) =>
              Effect.try({
                try: () =>
                  pty.spawn(shell ?? DEFAULT_SHELL, [], {
                    name: 'xterm-256color',
                    ...size,
                    cwd: options.cwd,
                    env,
                  }),
                catch: ptyStartFailed,
              }),
          );
        }),
        Effect.map((spawned) => {
          if (!spawned) return;
          child = spawned;
          spawned.onData((data) => {
            if (sessions.get(id) !== handle) return;
            options.post({
              command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_DATA,
              sessionId: id,
              data,
            });
          });
          spawned.onExit(({ exitCode }) => {
            if (sessions.get(id) !== handle) return;
            sessions.delete(id);
            options.post({
              command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_EXIT,
              sessionId: id,
              exitCode,
            });
          });
          for (const data of heldInput.splice(0)) spawned.write(data);
        }),
        Effect.catch((error: HostFailed) => {
          if (sessions.get(id) === handle) sessions.delete(id);
          return disposed ? Effect.void : Effect.fail(error);
        }),
        Effect.uninterruptible,
      );
    });

  return {
    /** The program one renderer request runs. */
    handle(
      message: DesktopWorkspaceInboundMessage,
    ): Effect.Effect<void, Error, ProcessServices> {
      switch (message.command) {
        case DESKTOP_WORKSPACE_COMMANDS.TERMINAL_START:
          return start(message.sessionId, message.cols, message.rows).pipe(
            // Said in the terminal too, which would otherwise look like a
            // shell that never printed a prompt.
            Effect.tapError((error: HostFailed) =>
              Effect.sync(() =>
                options.post({
                  command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_ERROR,
                  sessionId: message.sessionId,
                  message: `Could not start a terminal: ${error.message}`,
                }),
              ),
            ),
          );
        case DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT:
          return Effect.sync(() => {
            sessions.get(message.sessionId)?.write(message.data);
          });
        case DESKTOP_WORKSPACE_COMMANDS.TERMINAL_RESIZE:
          return Effect.sync(() => {
            sessions.get(message.sessionId)?.resize(message.cols, message.rows);
          });
        case DESKTOP_WORKSPACE_COMMANDS.TERMINAL_CLOSE:
          return Effect.sync(() => {
            sessions.get(message.sessionId)?.dispose();
          });
      }
    },

    /** Ends every session. */
    disposeAll(): void {
      for (const handle of [...sessions.values()]) handle.dispose();
    },
  };
}
