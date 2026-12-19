// How one window presents things: its dialogs, its preview and diff hosts,
// its browser hand-offs and its error reports. Built once per window; the
// project bindings, the settings surface and the shell all present through it
// rather than each reaching for Electron's `dialog` and `shell`.

import { app, dialog, type BrowserWindow } from 'electron';
import { Cause, Effect } from 'effect';

import { writeLogLine } from '@texra-ai/worldline/node';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import type { CoordinatorReview } from '@texra/shared/session/coordinatorReview';
import { HostFailed } from '@texra/hosts/uiHosts';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { OpenFilesDialog } from '@texra/controllers/session/launcherFilePicker';
import { DISCARD_CHANGES_COPY } from '../shared/discardChangesCopy.js';
import { choose, createDesktopDialogs } from './desktopDialogs.js';
import { desktopToolEditApprovalHost } from './desktopToolEditApproval.js';
import { createDesktopPreviewHost } from './desktopPreviewHost.js';
import { DESKTOP_RELEASES_PAGE_URL } from './desktopUpdateChecker.js';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { DesktopHostBridge } from './hostBridge.js';
import type { DesktopSpawn } from './desktopWindows.js';

export type DesktopWindowHost = ReturnType<typeof createDesktopWindowHost>;

export function createDesktopWindowHost(options: {
  window: BrowserWindow;
  spawn: DesktopSpawn;
  /** The renderer's push channels, installed before anything can post. */
  bridge: DesktopHostBridge;
  reviewCoordinator(review: CoordinatorReview): Effect.Effect<boolean, Error>;
  checkProjectClean(key: string): Effect.Effect<void, Error>;
}) {
  const { window, spawn, bridge } = options;
  const post = bridge.postToRenderer;

  const dialogs = createDesktopDialogs(window, spawn);
  const { notify } = dialogs;

  const logError = (message: string, error: unknown) =>
    Effect.logError(message).pipe(
      Effect.annotateLogs({ data: error }),
      withLogChannel('desktop'),
    );
  /** A failure nobody is shown: logged. */
  const reportBackgroundError = (error: unknown) =>
    logError('Desktop background operation failed', error);
  /** A terminal's resize or stop that threw in the pty host's synchronous
   *  methods, which have no fiber to log on. */
  const reportTerminalError = (error: unknown) =>
    writeLogLine('desktop', `A terminal call failed: ${toErrorMessage(error)}`);
  /** A failure the window shows in an error notice, without waiting for it
   *  to be dismissed; logged too. */
  const reportAsyncError = (error: unknown) =>
    logError('Desktop asynchronous operation failed', error).pipe(
      Effect.andThen(
        Effect.sync(() => spawn(notify('error', toErrorMessage(error)))),
      ),
    );

  /** A program whose failure or defect reaches the async-error report; an
   *  interrupt is its window closing, and reports nothing. */
  const reported = <E, R>(
    program: Effect.Effect<void, E, R>,
  ): Effect.Effect<void, never, R> =>
    Effect.catchCause(program, (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : reportAsyncError(Cause.squash(cause)),
    );

  // One preview host, which never presents: a caller that shows its own
  // failure (a session request, at its dispatcher) yields it as it is, and
  // one that leaves it to the window (a menu, a run's tool) wraps it in
  // `presented`.
  const previewHost = createDesktopPreviewHost(post);

  /** Run `program`, showing its failure in the window's error dialog first;
   *  the failure still reaches the caller. */
  const presented = <A, E extends { readonly message: string }, R>(
    program: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    program.pipe(Effect.tapError((error) => notify('error', error.message)));

  /**
   * Open a URL in the browser without keeping the caller waiting; the
   * browser never opening is shown in the window and logged, not swallowed.
   * The failure names the address by its origin (`externalOpenFailed`).
   */
  const openExternalInBackground = (url: string): void => {
    spawn(
      presented(previewHost.openExternal(url)).pipe(
        // The handler's parameter is the whole error type this expression can
        // carry, so a second failure added here fails to compile instead of
        // reading as a documentation URL that would not open.
        Effect.catch((error: HostFailed) => reportBackgroundError(error)),
      ),
    );
  };
  return {
    window,
    post,
    /** A session-protocol push: the session port's `send`. */
    postSession: bridge.postSession,
    dialogs,
    previewHost,
    /** `openExternal`, its failure the caller's to present. */
    openExternalUrl: previewHost.openExternal,
    openExternalInBackground,
    presented,
    reportAsyncError,
    reported,
    reportBackgroundError,
    reportTerminalError,
    /** Ask the current renderer immediately before closing a project. */
    reviewCoordinator: options.reviewCoordinator,
    checkProjectClean: options.checkProjectClean,
    /** Whether the user chose to discard their unsaved edits. */
    confirmDiscard: (): boolean =>
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        buttons: [DISCARD_CHANGES_COPY.keep, DISCARD_CHANGES_COPY.discard],
        defaultId: 0,
        cancelId: 0,
        title: 'Unsaved changes',
        message: DISCARD_CHANGES_COPY.question,
        detail: 'Your unsaved edits will be lost.',
      }) === 1,
    /** Tell the user a newer release exists. It opens the known-constant
     *  releases page rather than any network-provided URL, so an
     *  unauthenticated API response can never influence what
     *  `shell.openExternal` opens. */
    announceRelease: Effect.fn('announceRelease')(function* (
      version: string,
    ): Effect.fn.Return<void, HostFailed> {
      const download = yield* choose(window, {
        type: 'info',
        message: `TeXRA ${version} is available (you have ${app.getVersion()}).`,
        choices: [{ label: 'Download', value: true, default: true }],
        close: 'Later',
      });
      if (download) yield* previewHost.openExternal(DESKTOP_RELEASES_PAGE_URL);
    }),
    /** The folder the user picked, or undefined when they cancelled. */
    pickFolder: (title: string, defaultPath: string) =>
      fromHost('pickFolder', async () => {
        const result = await dialog.showOpenDialog(window, {
          title,
          defaultPath,
          properties: ['openDirectory'],
        });
        return result.canceled ? undefined : result.filePaths[0];
      }),
    /** The native dialog that opens several files. */
    openFileDialog: ((dialogOptions) =>
      fromHost('openFileDialog', async () => {
        const result = await dialog.showOpenDialog(window, {
          title: dialogOptions.title,
          defaultPath: dialogOptions.defaultPath,
          filters: dialogOptions.filters.map(({ name, extensions }) => ({
            name,
            extensions: [...extensions],
          })),
          properties: ['openFile', 'multiSelections'],
        });
        return result.canceled ? undefined : result.filePaths;
      })) satisfies OpenFilesDialog,
    /**
     * The tool-edit preview of one project: its diff and build views are
     * addressed by the project's own storage root, because the window shows
     * several open projects at once. It presents its own failures.
     */
    toolEditPreviewIn(roots: WorkspaceRoots) {
      return desktopToolEditApprovalHost({
        openPath: previewHost.openPath,
        openBuildDisplay: previewHost.openBuildDisplayIn(roots),
        post,
        session: roots.storage,
      });
    },
  };
}
