// One desktop window as a scoped program. Everything tied to the
// BrowserWindow (its fibers, its subscriptions, its project bindings and IPC
// listener) is a finalizer or a child of the scope it opens in; the scope's
// close is the window's teardown, awaited by whoever closes it (see
// `desktopWindows.ts`). Finalizers run in the reverse of their registration.

import { existsSync } from 'node:fs';

import {
  Effect,
  Exit,
  FiberHandle,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect';
import { Menu } from 'electron';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import type { HostDraftRequests } from '@texra/controllers/session/hostDraftRequests';
import { pdfOfFrame } from '../shared/appScheme.js';
import {
  DESKTOP_PROJECT_COMMANDS,
  type DesktopDrainProgress,
} from '../shared/desktopProjectMessages.js';
import { DESKTOP_SETTINGS_COMMAND } from '../shared/desktopSettingsMessages.js';
import { DESKTOP_SHELL_COMMANDS } from '../shared/desktopShellMessages.js';
import {
  DESKTOP_WORKSPACE_COMMANDS,
  type DesktopWorkspaceInboundMessage,
} from '../shared/desktopWorkspaceMessages.js';
import {
  DESKTOP_DOCS_URL,
  DESKTOP_LOCAL_COMMANDS,
  isDesktopMainCommand,
  type DesktopCommandId,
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
import { routeRequest, type DesktopRoutes } from './desktopRoutes.js';
import { createDesktopLogIpc } from './desktopLogIpc.js';
import { buildDesktopMenuTemplate } from './desktopMenuTemplate.js';
import {
  installDesktopNavigationPolicy,
  opensInBrowser,
} from './desktopNavigationPolicy.js';
import {
  openProjectBindings,
  type ProjectBinding,
  type ProjectBindings,
} from './desktopProjectBindings.js';
import { createProjectNavigation } from './desktopProjectNavigation.js';
import { desktopSlackSettings } from './slack/settings.js';
import type { DesktopLayout } from './platform/paths.js';
import type { DesktopUpdates } from './desktopUpdateChecker.js';
import { showDesktopUpdate } from './desktopUpdateDialog.js';
import { createDesktopWindowHost } from './desktopWindowHost.js';
import {
  bootstrapDesktopWindowLifecycle,
  type installDesktopBeforeQuitWiring,
} from './desktopWindowLifecycle.js';
import { openDesktopWindowTitle } from './desktopWindowTitle.js';
import { NATIVE_WINDOW_TITLE } from '@ui/copy/sessionTitle';
import type {
  DesktopSpawn,
  DesktopWindowHooks,
  OpenedDesktopWindow,
} from './desktopWindows.js';
import { isFatalDesktopShutdownRequested } from './fatalStartupError.js';
import { installDesktopHostBridge } from './hostBridge.js';
import {
  scopedFork,
  withProcessServices,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import type { TexraProcessRuntime } from '@texra/controllers/texraProcessLayer';
import type {
  DesktopProject,
  DesktopProjectRegistry,
  ProjectObserver,
} from './desktopProjects.js';

interface DesktopWindowOptions {
  readonly quit: ReturnType<typeof installDesktopBeforeQuitWiring>;
  /** The open projects, once they are: the launch's window loads its page
   *  while the background service is reached and the folders reopen. */
  readonly opened: Effect.Effect<{
    projects: DesktopProjectRegistry;
    updates: DesktopUpdates;
  }>;
  /** Updated by the service connection while its predecessor finishes. */
  readonly draining: SubscriptionRef.SubscriptionRef<DesktopDrainProgress>;
  /** Recording has one process owner, shared by every project and window. */
  readonly draftRequests: HostDraftRequests;
  /** The project in front of the user: the one the window shows, while it
   *  has focus, else null. The window is its one writer. */
  readonly inFront: SubscriptionRef.SubscriptionRef<DesktopProject | null>;
  /** This build's preload script. */
  readonly preload: DesktopLayout['preload'];
  /** The process runtime the composition root built. Every Effect this window
   *  runs runs on it. */
  readonly runtime: TexraProcessRuntime;
}

/** The one field every session message carries: which project it names. */
const SessionMessageEnvelopeSchema = Schema.Struct({ session: Schema.String });

/** Chromium's net error code for a load a newer one replaced, which is not a
 *  failure. */
const CHROMIUM_ERR_ABORTED = -3;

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
  // The window's programs. Their scope closes first when the window closes
  // (below), before anything they use.
  const programs = yield* Scope.fork(scope);
  const fork = yield* scopedFork<ProcessServices>().pipe(
    Scope.provide(programs),
  );
  const spawn: DesktopSpawn = fork;
  const logFollowing = yield* FiberHandle.make<void>();
  const window = yield* openDesktopBrowserWindow({
    title: NATIVE_WINDOW_TITLE.brand,
    preload: options.preload,
  });
  // What the page posted before the surfaces below existed, in order; unset
  // once they do. The routes and bindings a message is handed to are read
  // as it is handled, which is never before then.
  let heldUntilWired: (() => void)[] | undefined = [];
  const whenWired = (handle: () => void): void => {
    if (heldUntilWired) heldUntilWired.push(handle);
    else handle();
  };
  const dropped = (what: string) =>
    Effect.logWarning(`Dropped ${what}`).pipe(withLogChannel('desktop'));
  const bridge = yield* installDesktopHostBridge(window, {
    onCommand: (message) =>
      whenWired(() => {
        // The one run site for every request's program, and its one
        // report: a failure or defect reaches the window's error notice.
        spawn(host.reported(routeRequest(routes, message)));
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
        spawn(
          toBinding(
            addressed.success.session,
            'a renderer message',
            (binding) => binding.port.receive(message),
          ),
        );
      }),
  });
  const host = yield* createDesktopWindowHost({ window, fork, bridge });
  const { previewHost, prompts } = host;
  attachRendererConsoleLog(window.webContents);
  installDesktopNavigationPolicy(
    window.webContents,
    host.openExternalInBackground,
  );
  // The renderer owns editor dirtiness. For the whole window, Chromium
  // emits this event after the renderer's beforeunload handler
  // observes a dirty Monaco buffer and refuses the unload, so every close path
  // (quit, document reload, window close) asks here and nowhere else.
  bootstrapDesktopWindowLifecycle({
    webContents: window.webContents,
    onDocumentReloaded: () => {
      // A page that reloads before the surfaces exist holds nothing in them
      // yet, and what the replaced document posted has nobody to answer.
      if (heldUntilWired) heldUntilWired = [];
      else spawn(routing(resetForNewDocument));
    },
    confirmDiscard: host.dialogs.confirmDiscard,
    isFatalShutdownRequested: isFatalDesktopShutdownRequested,
    clearContinueQuitAfterWindowClose: () => {
      hooks.cancelPendingQuit();
      options.quit.cancelRestart();
    },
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
  loadDesktopWindow(window);

  // The menu's commands are this window's: on macOS, where the app outlives
  // its window, the window's close leaves only the app menu, also when it
  // closes while its projects still open.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (process.platform === 'darwin')
        Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }]));
    }),
  );
  const { projects, updates } = yield* options.opened;
  // Closed while the projects opened: nothing is left to wire.
  if (window.isDestroyed()) return { window, reveal: () => {} };
  const followTitle = yield* openDesktopWindowTitle(window);
  yield* followTitle(projects.state.active);
  const postUpdate = () =>
    host.post({
      command: DESKTOP_SHELL_COMMANDS.UPDATE_STATUS,
      status: SubscriptionRef.getUnsafe(updates.status),
    });
  yield* Effect.forkScoped(
    Stream.runForEach(SubscriptionRef.changes(updates.status), () =>
      Effect.sync(postUpdate),
    ),
  );

  const runMenuCommand = (id: DesktopCommandId): void => {
    if (isDesktopMainCommand(id))
      spawn(host.reported(routeRequest(routes, { command: id })));
    else host.post({ command: DESKTOP_SHELL_COMMANDS.RUN_COMMAND, id });
  };

  // The one writer of the project in front of the user.
  const { inFront } = options;
  const putInFront = (focused: boolean) =>
    SubscriptionRef.set(inFront, focused ? projects.state.active : null);
  const focused = () => spawn(putInFront(true));
  const unfocused = () => spawn(putInFront(false));
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      window.on('focus', focused);
      window.on('blur', unfocused);
      window.on('hide', unfocused);
    }),
    () =>
      Effect.andThen(
        Effect.sync(() => {
          if (window.isDestroyed()) return;
          window.off('focus', focused);
          window.off('blur', unfocused);
          window.off('hide', unfocused);
        }),
        putInFront(false),
      ),
  );
  const bindings: ProjectBindings = yield* openProjectBindings({
    host,
    projects,
    draftRequests: options.draftRequests,
    inFront,
  });
  /** What the project the window shows runs beside its binding: the title,
   *  and its settings from the first time it is shown. */
  const showProject = (project: DesktopProject) =>
    Effect.andThen(
      followTitle(project),
      bindings.get(project.key)?.settings ?? Effect.void,
    );
  const navigation = createProjectNavigation({ host, projects, bindings });

  // The page gets the list when it asks and on every change after that. A
  // change before it has asked is in the answer.
  let pageAskedForProjects = false;
  const postProjects = () => {
    const { open, active, recent } = projects.state;
    const keys: string[] = [];
    for (const { key, display } of open) {
      if (display.bot) keys.unshift(key);
      else keys.push(key);
    }
    host.post({
      command: DESKTOP_PROJECT_COMMANDS.PROJECTS,
      open: keys,
      activeKey: active.key,
      recent,
    });
  };
  const setMenu = (recent: readonly string[]) =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildDesktopMenuTemplate(runMenuCommand, {
          roots: recent,
          open: (root) => spawn(host.reported(projects.show(root))),
          clear: () => spawn(host.reported(projects.clearRecent())),
        }),
      ),
    );

  /** A document reload destroys its request correlations (an open prompt
   *  answers undefined) and recording ownership: new ports, same sessions.
   *  Its observation of the projects ends, releasing every binding, and a
   *  new one binds them again. */
  const resetForNewDocument = Effect.andThen(
    // First: a project being closed holds the selection while it asks the
    // old document, which can no longer answer.
    prompts.reset,
    Effect.gen(function* () {
      pageAskedForProjects = false;
      yield* Scope.close(observing, Exit.void);
      observing = yield* Scope.fork(observations);
      yield* observeProjects(observing);
    }),
  );

  // Which binding answers a renderer message is read on this lane. A reload's
  // reset claims it in `did-navigate`'s own step, so the new document's first
  // `subscribe` (or terminal) reaches the binding the reset makes, never the
  // one it is about to close.
  const routing = Semaphore.makeUnsafe(1).withPermit;
  /** Run `use` with the binding of the project a renderer message names, on
   *  the routing lane; a message for a project that is not open is dropped. */
  const toBinding = <E, R>(
    session: string,
    what: string,
    use: (binding: ProjectBinding) => Effect.Effect<void, E, R>,
  ) =>
    routing(
      Effect.suspend(() => {
        const binding = bindings.get(session);
        return binding
          ? use(binding)
          : dropped(`${what} for session ${session}: not open`);
      }),
    );

  // A PDF tab is a frame of this window, and a frame that cannot load tells
  // only the main process. A failure of any other frame is left to it.
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, url, isMainFrame) => {
      const pdfUrl = pdfOfFrame(url);
      if (isMainFrame || errorCode === CHROMIUM_ERR_ABORTED || !pdfUrl) return;
      const failed = Schema.decodeUnknownResult(
        DesktopPdfLoadFailedMessageSchema,
      )({
        command: DESKTOP_PDF_COMMANDS.LOAD_FAILED,
        pdfUrl,
        reason: existsSync(new URL(pdfUrl))
          ? `The viewer reported ${errorDescription}.`
          : 'The file is no longer on disk. Build the document again to reload it.',
      });
      if (Result.isSuccess(failed)) host.post(failed.success);
    },
  );

  const terminals = (request: DesktopWorkspaceInboundMessage) =>
    toBinding(request.session, 'a workspace request', (binding) =>
      binding.terminals.handle(request),
    );
  const routes: DesktopRoutes = {
    ...prompts.routes,
    ...(yield* desktopSlackSettings(host, projects.slack.opened)),
    ...createDesktopLogIpc(host.post, {
      readLog: () =>
        readDesktopLogSnapshot(projects.state.active.roots.workspace),
      following: logFollowing,
      pickLogPath: host.dialogs.pickLogPath,
    }),
    // The commands that reach the OS, whether the page or the native menu
    // asks.
    [DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES]: () =>
      showDesktopUpdate(host, updates, options.quit.restart),
    [DESKTOP_SHELL_COMMANDS.SET_UPDATE_MODE]: ({ mode }) =>
      updates.setMode(mode).pipe(
        Effect.onError(() => Effect.sync(postUpdate)),
        Effect.andThen(Effect.asVoid(updates.background)),
      ),
    [DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS]: () =>
      previewHost.openExternal(DESKTOP_DOCS_URL),
    [DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER]: () =>
      previewHost.openPath(getDesktopLogDirectory()),
    [DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER]: () =>
      navigation.openFolder(),
    // On the lane, so a reloaded page's view reaches the server its reset
    // makes.
    [DESKTOP_SETTINGS_COMMAND]: ({ session, client, message }) =>
      toBinding(session, 'a settings message', (binding) =>
        Effect.flatMap(binding.settings, (settings) =>
          settings.receive(client, message),
        ),
      ),
    [DESKTOP_WORKSPACE_COMMANDS.TERMINAL_START]: terminals,
    [DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT]: terminals,
    [DESKTOP_WORKSPACE_COMMANDS.TERMINAL_RESIZE]: terminals,
    [DESKTOP_WORKSPACE_COMMANDS.TERMINAL_CLOSE]: terminals,
    // The project list the renderer asks for once it boots.
    [DESKTOP_PROJECT_COMMANDS.REQUEST_PROJECTS]: () =>
      routing(
        projects.withSelection(
          Effect.sync(() => {
            pageAskedForProjects = true;
            postProjects();
            postUpdate();
          }),
        ),
      ),
    [DESKTOP_PROJECT_COMMANDS.OPEN_BOT]: () => navigation.openBot,
    [DESKTOP_PROJECT_COMMANDS.SELECT_PROJECT]: ({ key }) =>
      navigation.select(key),
    [DESKTOP_PROJECT_COMMANDS.CLOSE_PROJECT]: ({ key }) =>
      navigation.close(key),
    // The renderer names a folder, so only one the recent list holds opens:
    // a stale or forged root is dropped, never opened.
    [DESKTOP_PROJECT_COMMANDS.OPEN_RECENT]: ({ root }) =>
      projects.state.recent.includes(root)
        ? projects.show(root)
        : dropped(`a request to open ${root}: not a recent project`),
    [DESKTOP_SHELL_COMMANDS.OPEN_LINK]: ({ url }) =>
      opensInBrowser(url)
        ? Effect.sync(() => host.openExternalInBackground(url))
        : dropped(`a link the browser may not open: ${url}`),
    [DESKTOP_SHELL_COMMANDS.SET_THEME]: ({ preference, dark }) =>
      Effect.sync(() => syncDesktopWindowTheme(window, preference, dark)),
  };
  const observer: ProjectObserver = {
    bind: (project) => withProcessServices(runtime, bindings.bind(project)),
    release: bindings.release,
    show: (current, previous) =>
      withProcessServices(
        runtime,
        Effect.gen(function* () {
          if (window.isDestroyed()) return;
          if (current.recent !== previous?.recent) setMenu(current.recent);
          if (current.active !== previous?.active) {
            yield* putInFront(window.isFocused());
            yield* showProject(current.active);
          }
          if (pageAskedForProjects) postProjects();
        }),
      ),
  };
  /** The current document's observation of the projects; a reload replaces
   *  it, on the routing lane. */
  const observeProjects = (into: Scope.Scope) =>
    projects.observe(observer).pipe(Scope.provide(into));
  // Every document's observation is a child of one scope, registered
  // before the programs' close below, which therefore runs first: the
  // window's programs stop before any observation ends.
  const observations = yield* Scope.fork(scope);
  let observing = yield* Scope.fork(observations);
  yield* observeProjects(observing);
  yield* Effect.addFinalizer(() => Scope.close(programs, Exit.void));

  const held = heldUntilWired;
  heldUntilWired = undefined;
  for (const handle of held) handle();

  return { window, reveal: navigation.reveal };
});
