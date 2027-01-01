import { basename, dirname } from 'node:path';
import { Effect, FiberHandle, FileSystem, Stream } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';

import {
  DESKTOP_LOG_COMMANDS,
  type DesktopLogSnapshot,
} from '../shared/desktopLogMessages.js';
import { clipboard } from 'electron';
import type { HostFailed } from '@texra/hosts/uiHosts';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';
import {
  fromHostSync,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import { getDesktopLogFilePath } from './desktopAppLog.js';
import type { DesktopRoutes } from './desktopRoutes.js';

export function createDesktopLogIpc(
  post: (message: DesktopPush) => void,
  options: {
    readLog(): DesktopLogSnapshot;
    /** The window's one follow of the log file, run while its Logs tab is
     *  shown. */
    following: FiberHandle.FiberHandle<void>;
    readonly pickLogPath: Effect.Effect<string | undefined, HostFailed>;
  },
): DesktopRoutes<
  | typeof DESKTOP_LOG_COMMANDS.REQUEST_LOG
  | typeof DESKTOP_LOG_COMMANDS.FOLLOW_LOG
  | typeof DESKTOP_LOG_COMMANDS.COPY_LOG
  | typeof DESKTOP_LOG_COMMANDS.EXPORT_LOG
> {
  function postSnapshot(): DesktopLogSnapshot {
    const log = options.readLog();
    post({ command: DESKTOP_LOG_COMMANDS.SET_LOG, log });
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
          // A burst of entries is one repaint.
          Stream.debounce(300),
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

  return {
    [DESKTOP_LOG_COMMANDS.REQUEST_LOG]: () => Effect.sync(postSnapshot),
    [DESKTOP_LOG_COMMANDS.FOLLOW_LOG]: ({ following }) =>
      following
        ? Effect.asVoid(FiberHandle.run(options.following, follow))
        : FiberHandle.clear(options.following),
    [DESKTOP_LOG_COMMANDS.COPY_LOG]: () =>
      fromHostSync(
        'clipboard.writeText',
        () => clipboard.writeText(postSnapshot().text),
        'The log could not be copied',
      ),
    [DESKTOP_LOG_COMMANDS.EXPORT_LOG]: () =>
      Effect.gen(function* () {
        const { text } = postSnapshot();
        const filePath = yield* options.pickLogPath;
        if (!filePath) return;
        const fs = yield* FileSystem.FileSystem;
        yield* fs
          .writeFileString(filePath, text)
          .pipe(
            Effect.mapError((error) =>
              hostFailed(
                'exportLog',
                error,
                `The log could not be written to ${filePath}`,
              ),
            ),
          );
      }),
  };
}
