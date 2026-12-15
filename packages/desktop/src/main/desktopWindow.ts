// One desktop window as a scoped program. Everything tied to the
// BrowserWindow (its fibers, its subscriptions, its project bindings and IPC
// listener) is a finalizer or a child of the scope it opens in; the scope's
// close is the window's teardown, awaited by whoever closes it (see
// `desktopWindows.ts`). Finalizers run in the reverse of their registration.

import {
  Effect,
  FiberHandle,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect';
import { app, dialog, Menu } from 'electron';

import { Rejected } from '@texra-ai/worldline/schemas';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import type { HostDraftRequests } from '@texra/controllers/session/hostDraftRequests';
import {
  DESKTOP_PROJECT_COMMANDS,
  DesktopCloseProjectMessageSchema,
  DesktopOpenRecentProjectMessageSchema,
  DesktopSelectProjectMessageSchema,
  type DesktopDrainProgress,
} from '../shared/desktopProjectMessages.js';
import {
  DESKTOP_SHELL_COMMANDS,
  DesktopOpenLinkMessageSchema,
  DesktopSetThemeMessageSchema,
} from '../shared/desktopShellMessages.js';
import { DESKTOP_WORKSPACE_INBOUND_COMMANDS } from '../shared/desktopWorkspaceMessages.js';
import {
  DESKTOP_DOCS_URL,
  DESKTOP_LOCAL_COMMANDS,
} from '../shared/desktopCommandSurface.js';
import {
  DESKTOP_PDF_COMMANDS,
  DesktopPdfLoadFailedMessageSchema,
} from '../shared/desktopPdfMessages.js';
import {
  attachRendererConsoleLog,
  getDesktopLogDirectory,
  readDesktopLogSnapshot,
} from './desktopAppLog.js';
import {
  loadDesktopWindow,
  openDesktopBrowserWindow,
  syncDesktopWindowTheme,
} from './desktopBrowserWindow.js';
import {
  DesktopCommandMessageSchema,
  parsedRoute,
  type DesktopCommandRoute,
  type DesktopCommandRoutes,
} from './desktopIpcTypes.js';
import { createDesktopLogIpc } from './desktopLogIpc.js';
import { buildDesktopMenuTemplate } from './desktopMenuTemplate.js';
import { installDesktopNavigationPolicy } from './desktopNavigationPolicy.js';
import {
  openProjectBindings,
  type ProjectBindings,
} from './desktopProjectBindings.js';
import { createProjectNavigation } from './desktopProjectNavigation.js';
import {
  openProjectSurface,
  type ProjectSurface,
} from './desktopProjectSurface.js';
import { makeDesktopPrompts } from './desktopPromptController.js';
import { SETTINGS_VIEW_INBOUND_COMMANDS } from './desktopSettingsIpc.js';
import { createDesktopShellCommands } from './desktopShellIpc.js';
import type { DesktopLayout } from './platform/paths.js';
import { checkForDesktopUpdate } from './desktopUpdateChecker.js';
import { createDesktopWindowHost } from './desktopWindowHost.js';
import { bootstrapDesktopWindowLifecycle } from './desktopWindowLifecycle.js';
import { getDesktopWindowTitle } from './desktopWindowTitle.js';
import { NATIVE_WINDOW_TITLE } from '@ui/copy/sessionTitle';
import {
  desktopSpawner,
  type DesktopWindowHooks,
  type OpenedDesktopWindow,
} from './desktopWindows.js';
import { isFatalDesktopShutdownRequested } from './fatalStartupError.js';
import { installDesktopHostBridge } from './hostBridge.js';
import type { ProcessRuntime, ProcessServices } from '@texra-ai/worldline/host';
import type { DesktopProjectRegistry } from './desktopProjects.js';

interface DesktopWindowOptions {
  /** The open projects, once they are: the launch's window loads its page
   *  while the background service is reached and the folders reopen. */
  readonly projects: Effect.Effect<DesktopProjectRegistry>;
  /** Updated by the service connection while its predecessor finishes. */
  readonly draining: SubscriptionRef.SubscriptionRef<DesktopDrainProgress>;
  /** Recording has one process owner, shared by every project and window. */
  readonly draftRequests: HostDraftRequests;
  /** Where this build's preload script and renderer page are. */
  readonly layout: Pick<DesktopLayout, 'preload' | 'rendererPage'>;
  /** The process runtime the composition root built. Every Effect this window
   *  runs runs on it. */
  readonly runtime: ProcessRuntime;
}

/** The one field every session message carries: which project it names. */
const SessionMessageEnvelopeSchema = Schema.Struct({ session: Schema.String });

/** Chromium's net error codes for a load a newer one replaced, which is not a
 *  failure, and for a `file:` URL that names nothing. */
const CHROMIUM_ERR_ABORTED = -3;
const CHROMIUM_ERR_FILE_NOT_FOUND = -6;

/**
 * The window exists and its page loads before the projects are open: the
 * page paints with no project list, and what it posts meanwhile is answered
 * once every surface is wired. See {@link DesktopWindows.open}.
 */
export const openDesktopWindow = Effect.fn('desktop.openWindow')(function* (
  options: DesktopWindowOptions,
  hooks: DesktopWindowHooks,
): Effect.fn.Return<OpenedDesktopWindow, never, Scope.Scope | ProcessServices> {
  const { runtime } = options;
  const scope = yield* Scope.Scope;
  const spawn = desktopSpawner(runtime, scope);
  const logFollowing = yield* FiberHandle.make<void>();
  const window = yield* openDesktopBrowserWindow({
    title: NATIVE_WINDOW_TITLE.brand,
    preload: options.layout.preload,
  });
  // What the page posted before the surfaces below existed, in order; unset
  // once they do. The routes and bindings a message is handed to are read
  // as it is handled, which is never before then.
  let heldUntilWired: (() => void)[] | undefined = [];
  const whenWired = (handle: () => void): void => {
    if (heldUntilWired) heldUntilWired.push(handle);
    else handle();
  };
  const commandRoutes = new Map<string, DesktopCommandRoute>();
  const dropped = (what: string) =>
    Effect.logWarning(`Dropped ${what}`).pipe(withLogChannel('desktop'));
  const bridge = yield* installDesktopHostBridge(window, {
    onCommand: (message) =>
      whenWired(() => {
        const named = Schema.decodeUnknownResult(DesktopCommandMessageSchema)(
          message,
        );
        if (!Result.isSuccess(named)) {
          spawn(dropped('a renderer command with no command name'));
          return;
        }
        const command = named.success;
        const route = commandRoutes.get(command.command);
        if (!route) {
          spawn(dropped(`${command.command}: no surface routes it`));
          return;
        }
        // The one run site for every command's program, and its one
        // report: a failure or defect reaches the window's async-error
        // reporter.
        spawn(host.reported(route(command)));
      }),
    // A session message names its project: that project's port answers
    // it.
    onSession: (message) =>
      whenWired(() => {
        const addressed = Schema.decodeUnknownResult(
          SessionMessageEnvelopeSchema,
        )(message);
        if (!Result.isSuccess(addressed)) {
          spawn(dropped('a session message with no session key'));
          return;
        }
        const { session } = addressed.success;
        const receive = Effect.suspend(() => {
          const binding = bindings.get(session);
          return binding
            ? binding.port.receive(message)
            : dropped(`a renderer message for session ${session}: not open`);
        });
        spawn(routing(receive), { startImmediately: true });
      }),
  });
  const host = createDesktopWindowHost({ window, spawn, bridge });
  const { previewHost } = host;
  const promptController = yield* makeDesktopPrompts(host.post);
  attachRendererConsoleLog(window.webContents);
  installDesktopNavigationPolicy(
    window.webContents,
    host.openExternalInBackground,
  );
  // The renderer owns editor dirtiness. This event is the main process's only
  // reading of it: Chromium emits it after the renderer's beforeunload handler
  // observes a dirty Monaco buffer and refuses the unload, so every close path
  // (quit, document reload, window close) asks here and nowhere else.
  bootstrapDesktopWindowLifecycle({
    webContents: window.webContents,
    onDocumentReloaded: () => {
      // A page that reloads before the surfaces exist holds nothing in them
      // yet, and what the replaced document posted has nobody to answer.
      if (heldUntilWired) heldUntilWired = [];
      else spawn(routing(resetForNewDocument), { startImmediately: true });
    },
    confirmDiscard: host.confirmDiscard,
    isFatalShutdownRequested: isFatalDesktopShutdownRequested,
    clearContinueQuitAfterWindowClose: hooks.cancelPendingQuit,
  });
  const postStartup = () =>
    host.post({
      command: DESKTOP_PROJECT_COMMANDS.STARTUP,
      draining: SubscriptionRef.getUnsafe(options.draining),
    });
  // Deliver the current value on the first load and on a reload. The
  // window can do both while it waits for the project routes.
  window.webContents.on('dom-ready', postStartup);
  yield* Effect.forkScoped(
    Stream.runForEach(SubscriptionRef.changes(options.draining), () =>
      Effect.sync(postStartup),
    ),
  );
  loadDesktopWindow(window, options.layout.rendererPage);

  const projects = yield* options.projects;
  // Closed while the projects opened: nothing is left to wire.
  if (window.isDestroyed()) return { window, reveal: () => {} };
  window.setTitle(getDesktopWindowTitle(projects.active()));
  // Lightweight update check: at most once/day, notifies at most once per
  // release via a native dialog linking to the GitHub release page. Not a full
  // updater: no download, no install, no feed files. Disable with
  // TEXRA_NO_UPDATE_CHECK=1. Its dialog is this window's: a check still
  // running when the window closes stops with it, and the next window checks
  // again.
  spawn(
    checkForDesktopUpdate({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      notify: host.announceRelease,
    }).pipe(Effect.catch(host.reportBackgroundError)),
  );

  const shellCommands = createDesktopShellCommands(
    host.post,
    {
      [DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS]: () =>
        previewHost.openExternal(DESKTOP_DOCS_URL),
      [DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER]: () =>
        previewHost.openPath(getDesktopLogDirectory()),
      [DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER]: () =>
        navigation.openFolder(),
    },
    (program) => spawn(program.pipe(Effect.catch(host.reportAsyncError))),
  );

  const bindings: ProjectBindings = yield* openProjectBindings({
    host,
    projects,
    draftRequests: options.draftRequests,
    // `surface` is declared below and read only when a card asks.
    settings: () => surface.settings(),
    runSetup: Effect.gen(function* () {
      yield* navigation.openCoordinator;
      // Bind the new session before asking its launcher to select the chat.
      yield* followProjects;
      const coordinator = projects.list().find((p) => p.display.coordinator);
      const binding = coordinator && bindings.get(coordinator.key);
      if (!binding)
        return yield* new Rejected({
          reason: 'Coordinator closed before setup started.',
        });
      yield* binding.runSetup;
    }),
  });
  const surface: ProjectSurface = yield* openProjectSurface({
    host,
    runtime,
    projects,
    bindings,
    promptController,
  });
  const navigation = createProjectNavigation({
    host,
    spawn,
    projects,
    bindings,
  });

  // The page gets the list when it asks and on every change after that. A
  // change before it has asked is in the answer.
  let pageAskedForProjects = false;
  // The pinned project already has an entry when closed.
  const recentFolders = (roots: readonly string[]) =>
    roots.filter((root) => root !== projects.coordinatorRoot);
  const postProjects = () => {
    const {
      projects: open,
      activeKey,
      recent,
    } = SubscriptionRef.getUnsafe(projects.state);
    const keys: string[] = [];
    for (const { key, display } of open) {
      if (display.coordinator) keys.unshift(key);
      else keys.push(key);
    }
    host.post({
      command: DESKTOP_PROJECT_COMMANDS.PROJECTS,
      open: keys,
      activeKey,
      recent: recentFolders(recent),
    });
  };
  // The application menu lists the recent projects: built for the list as it
  // is now, and again each time it changes.
  yield* Effect.forkScoped(
    SubscriptionRef.changes(projects.state).pipe(
      Stream.map((state) => state.recent),
      Stream.changes,
      Stream.runForEach((recent) =>
        Effect.sync(() =>
          Menu.setApplicationMenu(
            Menu.buildFromTemplate(
              buildDesktopMenuTemplate(shellCommands.run, {
                roots: recentFolders(recent),
                open: (root) => spawn(host.reported(navigation.open(root))),
                clear: () => spawn(host.reported(projects.clearRecent())),
              }),
            ),
          ),
        ),
      ),
    ),
  );

  // The registry's changes and a navigation's reset both rebind the window's
  // projects and surface, and never overlap.
  const reconcileLane = yield* Semaphore.make(1);
  /** Follow the registry: bind a project that opened, release one that
   *  closed, and move the window's project-bound surfaces (settings, title)
   *  to the project it now shows. */
  const followProjects = reconcileLane.withPermits(1)(
    Effect.gen(function* () {
      yield* bindings.sync;
      yield* surface.attach();
      if (pageAskedForProjects) postProjects();
    }),
  );
  /** A document reload destroys its request correlations (an open prompt
   *  answers undefined) and recording ownership: new ports, same sessions. */
  const resetForNewDocument = reconcileLane.withPermits(1)(
    Effect.gen(function* () {
      pageAskedForProjects = false;
      yield* promptController.reset;
      yield* bindings.releaseAll;
      yield* bindings.sync;
      yield* surface.reattach();
    }),
  );

  // Which binding answers a renderer message is read on this lane. A reload's
  // reset claims it in `did-navigate`'s own step, so the new document's first
  // `subscribe` (or terminal) reaches the binding the reset makes, never the
  // one it is about to close.
  const routing = Semaphore.makeUnsafe(1).withPermit;

  // A PDF tab is a frame of this window, and a frame that cannot load tells
  // only the main process. A failure of any other frame does not decode as
  // a PDF's and is left to the frame.
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, url, isMainFrame) => {
      if (isMainFrame || errorCode === CHROMIUM_ERR_ABORTED) return;
      const failed = Schema.decodeUnknownResult(
        DesktopPdfLoadFailedMessageSchema,
      )({
        command: DESKTOP_PDF_COMMANDS.LOAD_FAILED,
        pdfUrl: url,
        reason:
          errorCode === CHROMIUM_ERR_FILE_NOT_FOUND
            ? 'The file is no longer on disk. Build the document again to reload it.'
            : `The viewer reported ${errorDescription}.`,
      });
      if (Result.isSuccess(failed)) host.post(failed.success);
    },
  );

  // One route per inbound command, each owned by one surface: the message's
  // `command` names the program that runs it.
  const claim = (
    commands: readonly string[],
    route: DesktopCommandRoute,
  ): DesktopCommandRoutes =>
    Object.fromEntries(commands.map((command) => [command, route]));
  for (const routes of [
    promptController.routes,
    claim(SETTINGS_VIEW_INBOUND_COMMANDS, (message) => {
      const settings = surface.settings();
      return settings
        ? settings.route(message)
        : dropped(`${message.command}: no project shows settings`);
    }),
    claim(DESKTOP_WORKSPACE_INBOUND_COMMANDS, (message) =>
      routing(Effect.suspend(() => bindings.workspaceRoute(message))),
    ),
    {
      // The project list the renderer asks for once it boots, and its select
      // and close requests.
      [DESKTOP_PROJECT_COMMANDS.REQUEST_PROJECTS]: () =>
        Effect.sync(() => {
          pageAskedForProjects = true;
          postProjects();
        }),
      [DESKTOP_PROJECT_COMMANDS.OPEN_COORDINATOR]: () =>
        navigation.openCoordinator,
      [DESKTOP_PROJECT_COMMANDS.SELECT_PROJECT]: parsedRoute(
        DesktopSelectProjectMessageSchema,
        (message) => navigation.select(message.key),
      ),
      [DESKTOP_PROJECT_COMMANDS.CLOSE_PROJECT]: parsedRoute(
        DesktopCloseProjectMessageSchema,
        (message) => navigation.close(message.key, message.hasUnsavedChanges),
      ),
      // The renderer names a folder, so only one the recent list holds opens:
      // a stale or forged root is dropped, never opened.
      [DESKTOP_PROJECT_COMMANDS.OPEN_RECENT]: parsedRoute(
        DesktopOpenRecentProjectMessageSchema,
        (message) =>
          SubscriptionRef.getUnsafe(projects.state).recent.includes(
            message.root,
          )
            ? navigation.open(message.root)
            : dropped(
                `${message.command}: ${message.root} is not a recent project`,
              ),
      ),
    },
    {
      // The page checked the scheme; it is checked again here, where the
      // address is handed to the operating system.
      [DESKTOP_SHELL_COMMANDS.OPEN_LINK]: parsedRoute(
        DesktopOpenLinkMessageSchema,
        ({ url }) => {
          const protocol = URL.parse(url)?.protocol;
          return protocol === 'http:' || protocol === 'https:'
            ? Effect.sync(() => host.openExternalInBackground(url))
            : dropped(`a link that is not a web address: ${url}`);
        },
      ),
      [DESKTOP_SHELL_COMMANDS.SET_THEME]: parsedRoute(
        DesktopSetThemeMessageSchema,
        ({ preference, dark }) =>
          Effect.sync(() => syncDesktopWindowTheme(window, preference, dark)),
      ),
    },
    createDesktopLogIpc(host.post, {
      readLog: () => readDesktopLogSnapshot(projects.active().roots.workspace),
      following: logFollowing,
      showSaveDialog: (dialogOptions) =>
        dialog.showSaveDialog(window, dialogOptions),
    }),
    shellCommands.routes,
  ]) {
    for (const [command, route] of Object.entries(routes)) {
      if (commandRoutes.has(command)) {
        throw new Error(`Two desktop surfaces route ${command}`);
      }
      commandRoutes.set(command, route);
    }
  }
  yield* reconcileLane.withPermits(1)(
    Effect.andThen(bindings.sync, surface.attach()),
  );
  // Subscribed last: the first change it sees may bind a project, which
  // needs every window surface above. Its first element is the state just
  // attached, so it changes nothing.
  yield* Effect.forkScoped(
    Stream.runForEach(SubscriptionRef.changes(projects.state), () =>
      host.reported(followProjects),
    ),
  );

  const held = heldUntilWired;
  heldUntilWired = undefined;
  for (const handle of held) handle();

  return { window, reveal: navigation.reveal };
});
