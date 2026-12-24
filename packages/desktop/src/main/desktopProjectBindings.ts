// One binding per open project for a window: the session
// bridge the renderer subscribes to, the project's `host` snapshot, its
// workspace transport and its presentation and launch path. Every open
// project is bound, not only the shown one: the rail lists them all from
// their own views. A binding is a scope: everything it holds is a finalizer
// of it, and releasing a project closes that scope, awaited.

import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Path,
  PubSub,
  Scope,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { HttpClient } from 'effect/http';

import {
  ToolAvailability,
  scopedFork,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import {
  AppState,
  ToolCatalog,
  ToolRegistry,
  withLogChannel,
  GlobalValues,
  Secrets,
} from '@texra-ai/worldline/plugins';
import type { HostDraftRequests } from '@texra/controllers/session/hostDraftRequests';
import type { TexraProcessServices } from '@texra/controllers/texraProcessLayer';
import { openGuiWindow } from '@texra/controllers/session/openGuiWindow';
import { windowWorkingDirectory } from '@texra/controllers/session/openProjectSession';
import type {
  AttachedPort,
  SessionBridge,
} from '@texra/controllers/session/SessionBridge';
import { DESKTOP_SETTINGS_COMMAND } from '../shared/desktopSettingsMessages.js';
import {
  DESKTOP_WORKSPACE_COMMANDS,
  type DesktopWorkspaceInboundMessage,
  type DesktopWorkspaceReply,
} from '../shared/desktopWorkspaceMessages.js';
import { createDesktopHostRequests } from './desktopHostRequests.js';
import { createDesktopPtyHost } from './desktopPtyHost.js';
import {
  createDesktopSettingsIpc,
  type DesktopSettingsIpc,
} from './desktopSettingsIpc.js';
import { desktopSignInPresenter } from './desktopSignInPresenters.js';
import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

interface ProjectBinding {
  readonly bridge: SessionBridge;
  /** This window's port on the project's bridge. */
  readonly port: AttachedPort;
  /** The project's settings. The first use starts them, and they then last
   *  as long as the binding: they hold the results of probing the project's
   *  tools, which the launcher's coding agents are read from too. */
  readonly settings: Effect.Effect<DesktopSettingsIpc, never, ProcessServices>;
  /** The project's terminals, which answer its workspace messages. */
  readonly terminals: ReturnType<typeof createDesktopPtyHost>;
  /** The binding's lifetime; closing it releases everything above. */
  readonly scope: Scope.Closeable;
  readonly focus: () => void;
}

export interface ProjectBindings {
  get(key: string): ProjectBinding | undefined;
  bind(
    project: DesktopProject,
  ): Effect.Effect<void, never, TexraProcessServices>;
  release(project: DesktopProject): Effect.Effect<void>;
  /** Release every binding: a navigation destroys the document's request
   *  correlations and recording ownership, new ports on the same sessions. */
  readonly releaseAll: Effect.Effect<void>;
  /** Answer a project's workspace message (its terminals).
   *  A closed project's request is dropped, not routed to a stranger. */
  workspaceRequest(
    message: DesktopWorkspaceInboundMessage,
  ): Effect.Effect<void, Error, ProcessServices>;
}

interface ProjectBindingsOptions {
  readonly host: DesktopWindowHost;
  readonly projects: DesktopProjectRegistry;
  /** Recording has one process owner, shared by every project and window. */
  readonly draftRequests: HostDraftRequests;
}

export const openProjectBindings = Effect.fn('desktop.openProjectBindings')(
  function* (
    options: ProjectBindingsOptions,
  ): Effect.fn.Return<ProjectBindings, never, Scope.Scope | ProcessServices> {
    const { host, projects } = options;
    const { dialogs, previewHost } = host;
    const bindingsScope = yield* Scope.fork(yield* Scope.Scope);
    // A settings command, a sign-in above all, outlives its project's binding.
    const fork = yield* scopedFork<ProcessServices>();
    const bindings = new Map<string, ProjectBinding>();
    const focused = () => bindings.get(projects.state.active.key)?.focus();
    yield* Effect.acquireRelease(
      Effect.sync(() => host.window.on('focus', focused)),
      () =>
        Effect.sync(() => {
          if (!host.window.isDestroyed()) host.window.off('focus', focused);
        }),
    );

    const bindProject = Effect.fn('desktop.bindProject')(function* (
      project: DesktopProject,
    ) {
      // A late terminal callback belongs to the old document, even after
      // the same folder opens again under this key.
      const owner = yield* Scope.Scope;
      const post = (message: DesktopWorkspaceReply) =>
        owner.state._tag !== 'Closed' &&
        host.post({ ...message, session: project.key });
      const terminals = createDesktopPtyHost({
        cwd: yield* windowWorkingDirectory(project.roots.workspace),
        post,
        onError: host.reportTerminalError,
      });
      const settings = yield* Effect.cached(
        createDesktopSettingsIpc({
          roots: project.roots,
          fork,
          send: (message) =>
            host.post({ command: DESKTOP_SETTINGS_COMMAND, ...message }),
          signInPresenter: desktopSignInPresenter({
            window: host.window,
            openExternal: previewHost.openExternal,
            notify: dialogs.notify,
            spawn: fork,
          }),
          bindings: {
            // The window's dialogs behind the host-neutral port. A prompt the
            // window closes or reloads under answers "no answer"; one the
            // renderer could not show fails, as the native confirmation does
            // once the window it anchors to is gone.
            dialogs: {
              notify: dialogs.notify,
              confirm: dialogs.confirm,
              input: host.prompts.request,
            },
            // The one browser hand-off every settings URL takes. Its failure
            // reaches the settings body's own report, so the opener shows no
            // dialog of its own: one failed open, one dialog. The same holds
            // for a file the body opens.
            externalOpener: previewHost,
            openPath: previewHost.openPath,
            openDirectory: previewHost.openPath,
            runInTerminal: (_name, command) =>
              Effect.sync(() => {
                post({
                  command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_OPEN_COMMAND,
                  initialCommand: command,
                });
              }),
          },
        }).pipe(Scope.provide(owner)),
      );
      const now = () =>
        projects.state.active === project && host.window.isFocused();
      // Each focus the window gains while this project is shown.
      const gained = yield* PubSub.unbounded<void>();
      const focus = () => {
        PubSub.publishUnsafe(gained, undefined);
      };
      const gui = yield* openGuiWindow({
        runs: project,
        roots: project.roots,
        project: project.display,
        // The window is its project: no other folder, and no watcher of its
        // files beside TeXRA's own writes.
        workspaceRoots: () => [],
        workspaceRootsChanged: Stream.never,
        filesChanged: Stream.never,
        toolEdits: host.toolEditPreviewIn(project.roots),
        focus: { now, gained: Stream.fromPubSub(gained) },
        draftRequests: options.draftRequests,
        host: createDesktopHostRequests({
          // Bot callbacks outlive an individual settings view; worker replies
          // outlive a turn but never their window binding.
          scope: owner,
          services: Context.pick(
            GlobalValues,
            Secrets,
            HttpClient.HttpClient,
            FileSystem.FileSystem,
            Path.Path,
            ChildProcessSpawner,
            AppState,
            ToolCatalog,
            ToolRegistry,
            ToolAvailability,
          )(yield* Effect.context<ProcessServices>()),
          window: host,
          project,
          projects,
          settings,
        }),
      });
      const { bridge, snapshot } = gui;
      yield* Effect.forkScoped(
        // A tool's edits and a service task's files go straight to disk, past
        // the editor's own write path, and the file tree caches its listing
        // with no watcher behind it: each write tells it to list again.
        Stream.runForEach(snapshot.filesWritten, () =>
          Effect.sync(() =>
            post({ command: DESKTOP_WORKSPACE_COMMANDS.FILES_CHANGED }),
          ),
        ),
        { startImmediately: true },
      );
      const port = yield* bridge
        .attach({
          id: `window:${host.window.id}`,
          send: host.postSession,
        })
        .pipe(Effect.orDie);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => terminals.disposeAll()),
      );
      return {
        bridge,
        port,
        settings,
        terminals,
        focus,
      };
    });

    const bind = Effect.fn('bind')(function* (project: DesktopProject) {
      const scope = yield* Scope.fork(bindingsScope);
      const binding = yield* bindProject(project).pipe(
        Scope.provide(scope),
        Effect.onError(() => Scope.close(scope, Exit.void)),
      );
      bindings.set(project.key, { ...binding, scope });
    });
    const release = Effect.fnUntraced(function* (project: DesktopProject) {
      const binding = bindings.get(project.key);
      if (!binding) return;
      bindings.delete(project.key);
      yield* Scope.close(binding.scope, Exit.void);
    });
    const releaseAll = Effect.suspend(() => {
      const open = [...bindings.values()];
      bindings.clear();
      return Effect.forEach(
        open,
        (binding) => Scope.close(binding.scope, Exit.void),
        { discard: true },
      );
    });
    yield* Effect.addFinalizer(() => releaseAll);

    return {
      get: (key) => bindings.get(key),
      bind,
      release,
      releaseAll,
      workspaceRequest: (message) =>
        bindings.get(message.session)?.terminals.handle(message) ??
        Effect.logWarning(
          `Dropped a workspace request for closed project ${message.session}`,
        ).pipe(withLogChannel('desktop')),
    };
  },
);
