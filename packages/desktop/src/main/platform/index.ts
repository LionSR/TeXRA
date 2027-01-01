import { app } from 'electron';
import { Effect, ManagedRuntime, Scope } from 'effect';

import { withForkFailureReporting } from '@texra-ai/worldline/transcript';
import { nodeFileServices } from '@texra-ai/worldline/node';
import {
  openGlobalConfig,
  openProjectRoots,
} from '@texra/controllers/session/openProjectSession';
import { defaultNodeStorageRoot } from '@texra/platform/defaults/nodeStorage';
import {
  checkResourcesPath,
  texraProcessLayer,
} from '@texra/controllers/texraProcessLayer';

// Local file imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { adoptLoginShellEnvironment } from '@texra/platform/defaults/loginShellEnvironment';
import { desktopLayout } from './paths.js';
export const initializeElectronPlatform = Effect.fn(
  'initializeElectronPlatform',
)(function* (
  mainDir: string,
  /** The user's login-shell variables, being read already. */
  loginShell: Effect.Effect<Readonly<Record<string, string>>, Error>,
) {
  // Shared with the CLI, so both hosts show one history.
  const dataRoot = defaultNodeStorageRoot();
  const layout = desktopLayout(mainDir, app.isPackaged);
  const resourcesPath = yield* checkResourcesPath(layout.resourcesPath).pipe(
    Effect.provide(nodeFileServices),
  );
  // The one Effect runtime of this process, which the entry disposes last.
  const runtime = withForkFailureReporting(
    ManagedRuntime.make(
      texraProcessLayer({
        name: 'desktop',
        storageRoot: dataRoot,
        resourcesPath,
        usageLog: {
          version: app.getVersion(),
          editorType: 'desktop',
        },
        // The log file goes with a bug report.
        minimumLogLevel: 'Debug',
      }),
    ),
  );

  // The fallback project's scope, holding its state and its eventual session.
  const processScope = Scope.makeUnsafe();
  // The rest of the platform, which the entry runs first in its startup
  // program, whose failure closes `processScope`.
  const initialize = Effect.gen(function* () {
    // An app the OS launched has a minimal environment: take the user's login
    // shell's before any command runs.
    yield* loginShell.pipe(
      Effect.flatMap(adoptLoginShellEnvironment),
      Effect.catch((error) =>
        Effect.logWarning(
          `${error.message}; commands run with the PATH the app was started with, plus TeXRA's own tool directories`,
        ).pipe(withLogChannel('desktop')),
      ),
    );
    // What these opens find wrong, for the entry to show once a window exists.
    const configWarnings: string[] = [];
    const warn = (message: string) =>
      Effect.sync(() => {
        configWarnings.push(message);
      });
    const globalConfigStore = yield* openGlobalConfig(dataRoot, warn);
    // What the window shows before a folder is open.
    const processRoots = yield* openProjectRoots(
      dataRoot,
      undefined,
      globalConfigStore,
      warn,
    );
    return { processRoots, globalConfigStore, configWarnings };
  });
  return { runtime, processScope, initialize, dataRoot, layout };
});
