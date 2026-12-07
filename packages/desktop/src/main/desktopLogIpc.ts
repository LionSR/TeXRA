import { basename, dirname } from 'node:path';
import { Effect, FiberHandle, FileSystem, Stream } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';

import {
  DESKTOP_LOG_COMMANDS,
  DesktopFollowLogMessageSchema,
  type DesktopLogSnapshot,
} from '../shared/desktopLogMessages.js';
import {
  clipboard,
  type SaveDialogOptions,
  type SaveDialogReturnValue,
} from 'electron';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';
import {
  fromHost,
  fromHostSync,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import { getDesktopLogFilePath } from './desktopAppLog.js';
import { parsedRoute, type DesktopCommandRoutes } from './desktopIpcTypes.js';

/** How long the log file must stay quiet before a follow pushes it: a burst
 *  of entries is one repaint. */
const LOG_FOLLOW_QUIET_MS = 300;

interface DesktopLogIpcOptions {
  readLog(): DesktopLogSnapshot;
  /** The window's one follow of the log file, run while its Logs tab is
   *  shown; closing the window interrupts it. */
  following: FiberHandle.FiberHandle<void>;
  showSaveDialog(options: SaveDialogOptions): Promise<SaveDialogReturnValue>;
}

export function createDesktopLogIpc(
  post: (message: DesktopPush) => void,
  options: DesktopLogIpcOptions,
): DesktopCommandRoutes {
  function postSnapshot(): DesktopLogSnapshot {
    const log = options.readLog();
    post({
      command: DESKTOP_LOG_COMMANDS.SET_LOG,
      log,
    });
    return log;
  }

  /** Push the log now, then each time its file changes. A watch the OS
   *  refuses ends the follow with a warning; Refresh still reads the log. */
  const follow = Effect.suspend(() => {
    postSnapshot();
    // The real path: the snapshot's is redacted for display.
    const path = getDesktopLogFilePath();
    return FileSystem.FileSystem.use((fs) =>
      Stream.runForEach(
        fs.watch(dirname(path)).pipe(
          Stream.filter((event) => basename(event.path) === basename(path)),
          Stream.debounce(LOG_FOLLOW_QUIET_MS),
        ),
        () => Effect.sync(postSnapshot),
      ),
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `The desktop log is no longer followed: ${toErrorMessage(error)}`,
        ),
      ),
    );
  });

  const copyLog = (text: string) =>
    fromHostSync(
      'clipboard.writeText',
      () => clipboard.writeText(text),
      'The log could not be copied',
    );

  // A cancelled dialog, or one that names no file, writes nothing.
  const exportLog = (text: string) =>
    fromHost(
      'dialog.showSaveDialog',
      () =>
        options.showSaveDialog({
          title: 'Export TeXRA Desktop Log',
          defaultPath: 'texra-desktop-log.txt',
          filters: [{ name: 'Text Logs', extensions: ['txt', 'log'] }],
        }),
      'The save dialog could not be shown',
    ).pipe(
      Effect.flatMap(({ canceled, filePath }) =>
        canceled || !filePath
          ? Effect.void
          : FileSystem.FileSystem.use((fs) =>
              fs.writeFileString(filePath, text),
            ).pipe(
              Effect.mapError((error) =>
                hostFailed(
                  'exportLog',
                  error,
                  `The log could not be written to ${filePath}`,
                ),
              ),
            ),
      ),
    );

  return {
    [DESKTOP_LOG_COMMANDS.REQUEST_LOG]: () => Effect.sync(postSnapshot),
    [DESKTOP_LOG_COMMANDS.FOLLOW_LOG]: parsedRoute(
      DesktopFollowLogMessageSchema,
      ({ following }) =>
        following
          ? Effect.asVoid(FiberHandle.run(options.following, follow))
          : FiberHandle.clear(options.following),
    ),
    [DESKTOP_LOG_COMMANDS.COPY_LOG]: () =>
      Effect.suspend(() => copyLog(postSnapshot().text)),
    [DESKTOP_LOG_COMMANDS.EXPORT_LOG]: () =>
      Effect.suspend(() => exportLog(postSnapshot().text)),
  };
}
