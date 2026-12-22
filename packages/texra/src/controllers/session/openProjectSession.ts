/**
 * Where a GUI window's project session lives, decided once for every host:
 * a folder whose window reached the background service runs its tasks
 * there, and this process opens no session for it; any other window (no
 * folder, no service) opens the project's session here, for the caller's
 * scope. The window's state carries the answer (`GuiSession.where`), so its
 * banner says when a folder's tasks run here.
 */
import { Clock, type Context, Effect, Result, type Scope } from 'effect';

import {
  type LocalSession,
  type SessionOpenError,
  Sessions,
  type WorkspaceRoots,
} from '@texra-ai/worldline';
import {
  type ConfigStore,
  GlobalDatabase,
  type JsonFileFailed,
  openNodeWorkspaceRoots,
  readHomeDirectory,
} from '@texra-ai/worldline/node';
import { logFailure, withLogChannel } from '@texra-ai/worldline/plugins';
import { continuesAt } from '@texra-ai/worldline/schemas';
import { recordFirstCompletedRun } from '@texra/controllers/onboarding/onboardingFunnel';
import { HostWindows } from '@texra/controllers/server/hostWindows';
import { attachWindowHost } from '@texra/controllers/server/windowHost';
import {
  serviceFileWrite,
  serviceProjectState,
  serviceSession,
} from '@texra/controllers/server/serviceSession';
import { writeFileIfUnchanged } from '@texra/controllers/session/projectFileWrite';
import {
  openTexraGlobalConfigStore,
  openTexraWorkspaceConfigStores,
} from '@texra/platform/defaults/nodeStores';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { runsHereOnlyMessage } from '@ui/copy/sessionStore';
import type { ServiceLink } from '@texra/controllers/server/client';
import type { GuiSession } from './openGuiWindow';

const CHANNEL = 'openProjectSession';

/** How a host shows a warning, without waiting for the person. */
type Warn = (message: string) => Effect.Effect<void>;

/** Log and show problems with values, file access or the scope of a setting.
 *  An unknown project key is logged separately and needs no dialog. */
const tellConfigWarnings = (warnings: readonly string[], warn: Warn) =>
  Effect.forEach(
    warnings,
    (message) =>
      Effect.logWarning(message).pipe(
        withLogChannel(CHANNEL),
        Effect.andThen(warn(message)),
      ),
    { discard: true },
  );

/**
 * Open the store over the process's global config file under `storageRoot`,
 * the one every project's roots layer their own stores over. `warn` shows
 * what the open found wrong with the file.
 */
export const openGlobalConfig = Effect.fn('openGlobalConfig')(function* (
  storageRoot: string,
  warn: Warn,
) {
  const { store, warnings } = yield* openTexraGlobalConfigStore(
    TEXRA_SETTINGS.catalog,
    storageRoot,
  );
  yield* tellConfigWarnings(warnings, warn);
  return store;
});

/**
 * The directory a window works in: its project's folder; with no folder open
 * the home directory, not the app's own process directory (`/` when
 * launched from the dock). Where no home can be determined (some containers
 * and remote hosts) the process directory stands, and the warning says why.
 * A window's terminal opens there, and a relative path typed in the window
 * resolves there.
 */
export const windowWorkingDirectory = (
  workspace: string | undefined,
): Effect.Effect<string> =>
  workspace !== undefined
    ? Effect.succeed(workspace)
    : Effect.suspend(() => Effect.fromResult(readHomeDirectory())).pipe(
        Effect.catch((error) =>
          logFailure(
            CHANNEL,
            'No home directory could be determined; the window works in the app directory.',
          )(error).pipe(Effect.as(process.cwd())),
        ),
      );

/** Why a project did not open: a config file could not be read, or its
 *  session's store would not open. */
export type ProjectOpenError = JsonFileFailed | SessionOpenError;

/**
 * Open the roots of the project at `workspaceRoot` (undefined: a window with
 * no folder) for the caller's scope: its project and local config stores
 * over the process's `globalConfig`, and its state. A project whose host
 * reached the background service (`service`) keeps its state there, so this
 * process opens no store of it. `warn` shows what the config open found
 * wrong. The one open of a project's roots the windows and the service make.
 */
export const openProjectRoots = Effect.fn('openProjectRoots')(function* (
  storageRoot: string,
  workspaceRoot: string | undefined,
  globalConfig: ConfigStore,
  service: ServiceLink | undefined,
  warn: Warn,
) {
  const { warnings, unknownKeys, ...configs } =
    yield* openTexraWorkspaceConfigStores(
      TEXRA_SETTINGS.catalog,
      storageRoot,
      workspaceRoot,
    );
  for (const message of unknownKeys)
    yield* Effect.logWarning(message).pipe(withLogChannel(CHANNEL));
  yield* tellConfigWarnings(warnings, warn);
  return yield* openNodeWorkspaceRoots({
    workspaceRoot,
    storageRoot,
    config: {
      ...configs,
      global: globalConfig,
      catalog: TEXRA_SETTINGS.catalog,
    },
    ...(service !== undefined &&
      workspaceRoot !== undefined && {
        workspaceState: serviceProjectState(service, workspaceRoot),
      }),
  });
});

/**
 * Open the session of the project at `roots`. `reached` is the host's one
 * attempt to reach the background service.
 */
export const openProjectSession = Effect.fn('openProjectSession')(function* (
  roots: WorkspaceRoots,
  reached: Result.Result<ServiceLink, Error>,
): Effect.fn.Return<GuiSession, Error, Scope.Scope | Sessions | HostWindows> {
  const { workspace } = roots;
  if (workspace !== undefined && Result.isSuccess(reached)) {
    const link = reached.success;
    const session = yield* serviceSession(link, workspace, roots);
    return {
      where: { service: link },
      session,
      attachHost: (window, focused) =>
        attachWindowHost(link, workspace, window, focused),
      writeFile: serviceFileWrite(link),
    };
  }
  // A folder the service would hold runs here because it is out of reach;
  // a window with no folder always runs here.
  const local =
    workspace !== undefined && Result.isFailure(reached)
      ? runsHereOnlyMessage('window', reached.failure.message)
      : null;
  if (local !== null)
    yield* Effect.logWarning(local).pipe(withLogChannel(CHANNEL));
  const session = yield* openLocalSession(yield* Sessions, roots);
  yield* continueWaiting(session);
  const hosts = yield* HostWindows;
  return {
    where: { local },
    session,
    attachHost: (window, focused) =>
      hosts.attachLocal(session, window, focused),
    writeFile: writeFileIfUnchanged,
  };
});

/**
 * Continue each conversation of `session` that is due to go on by itself
 * later (`continuesAt`: a note it wrote for a later time, or a turn to send
 * again when its plan's limit resets) and that no process drives, so its own
 * loop here waits for that time: without this one arranged before a restart
 * would wait until a person continued the conversation. Only a conversation
 * between turns with nothing readable yet and its time still in the future
 * is continued, so opening a project starts no turn: a time already past, a
 * message or an interrupted turn waits for a person. One that cannot
 * continue keeps its note or its failed turn.
 */
export const continueWaiting = Effect.fn('continueWaiting')(
  function* (session: LocalSession) {
    // The initial listing can still be empty while the store is read.
    // Test the due times only after that first complete view arrives.
    const { listing } = yield* session.view.applied(session.view.head());
    const now = yield* Clock.currentTimeMillis;
    for (const [runId, run] of listing.runs) {
      const next = continuesAt(run);
      if (
        run.standing.kind === 'waiting' &&
        !run.standing.held &&
        next !== undefined &&
        next > now &&
        run.queuedFollowUps.every(({ due }) => due !== undefined)
      ) {
        // One model's setup must not delay another conversation's reader.
        yield* session
          .resume(runId, { interactive: true })
          .pipe(
            Effect.catch(
              logFailure(
                CHANNEL,
                `The task ${runId} was not continued to wait until it is due. A person can still continue it.`,
              ),
            ),
            Effect.forkScoped,
          );
      }
    }
  },
  Effect.forkScoped(),
  Effect.asVoid,
);

/** What a host says at startup when its open of the global store moved a
 *  damaged one aside, or null. */
export const damagedSettingsNotice = Effect.map(
  GlobalDatabase,
  ({ movedAside }) =>
    movedAside &&
    `TeXRA's saved settings and project list were damaged and moved to ${movedAside.aside}. Starting fresh.`,
);

/**
 * Open the persistent session of the project at `roots` in this process,
 * closed with the caller's scope, and record the onboarding milestone its
 * first completed run marks: the one local open every host makes (a GUI
 * window, the CLI's platform, a project of the background service). A
 * damaged store moved aside at open is said here, to the first host that
 * attaches; the store's own warning is in the log.
 */
export const openLocalSession = (
  sessions: Context.Service.Shape<typeof Sessions>,
  roots: WorkspaceRoots,
): Effect.Effect<LocalSession, SessionOpenError, Scope.Scope> =>
  Effect.acquireRelease(
    sessions.open(roots, { persistent: true, answeredFromView: true }),
    // The one close every session takes: its runs stopped under the
    // shutdown deadline, the ones still live past it ended, its
    // artifacts flushed, its entry released.
    (opened) => sessions.close(opened.roots),
  ).pipe(
    Effect.tap(recordFirstCompletedRun),
    Effect.tap((session) => {
      const moved = session.storeMovedAside;
      return moved === null
        ? Effect.void
        : session.emit('requestShowInstruction', {
            key: `store-moved-aside-${moved.aside}`,
            message: `Saved task history for this project was damaged and moved to ${moved.aside}. Starting fresh.`,
          });
    }),
  );
