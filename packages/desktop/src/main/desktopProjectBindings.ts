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
  Queue,
  Scope,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { HttpClient } from 'effect/http';

import {
  ToolAvailability,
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
import {
  DESKTOP_WORKSPACE_COMMANDS,
  DesktopWorkspaceInboundMessageSchema,
  type DesktopWorkspaceReply,
} from '../shared/desktopWorkspaceMessages.js';
import { createDesktopHostRequests } from './desktopHostRequests.js';
import { createDesktopPtyHost } from './desktopPtyHost.js';
import { parsedRoute, type DesktopCommandRoute } from './desktopIpcTypes.js';
import type { DesktopSettingsIpc } from './desktopSettingsIpc.js';
import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

interface ProjectBinding {
  readonly runSetup: Effect.Effect<void, never, ProcessServices>;
  readonly bridge: SessionBridge;
  /** This window's port on the project's bridge. */
  readonly port: AttachedPort;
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
  readonly workspaceRoute: DesktopCommandRoute;
}

interface ProjectBindingsOptions {
  readonly runSetup: Effect.Effect<void, Error, ProcessServices>;
  readonly host: DesktopWindowHost;
  readonly projects: DesktopProjectRegistry;
  /** Recording has one process owner, shared by every project and window. */
  readonly draftRequests: HostDraftRequests;
  /** The window's settings surface, built after these bindings and absent
   *  while the window switches projects. */
  readonly settings: () => DesktopSettingsIpc | undefined;
}

export const openProjectBindings = Effect.fn('desktop.openProjectBindings')(
  function* (
    options: ProjectBindingsOptions,
  ): Effect.fn.Return<ProjectBindings, never, Scope.Scope> {
    const { host, projects } = options;
    // Window shutdown stops the surfaces registered later before their bindings.
    const bindingsScope = yield* Scope.fork(yield* Scope.Scope);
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
      // A reconnect starts a new subscription. Tell it the current focus,
      // never a focus the project had before the connection was lost.
      const now = () =>
        projects.state.active === project && host.window.isFocused();
      let target: Queue.Enqueue<void> | undefined;
      const focus = () => {
        if (target) Queue.offerUnsafe(target, undefined);
      };
      const gained = Stream.callback<void>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            target = queue;
            if (now()) focus();
          }),
          () =>
            Effect.sync(() => {
              if (target === queue) target = undefined;
            }),
        ),
      );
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
        focus: { now, gained },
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
          settings: options.settings,
          runSetup: options.runSetup,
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
        terminals,
        runSetup: gui.runSetup,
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
      workspaceRoute: parsedRoute(
        DesktopWorkspaceInboundMessageSchema,
        (message) => {
          const binding = bindings.get(message.session);
          if (!binding) {
            return Effect.logWarning(
              `Dropped a workspace request for closed project ${message.session}`,
            ).pipe(withLogChannel('desktop'));
          }
          return binding.terminals.handle(message);
        },
      ),
    };
  },
);
