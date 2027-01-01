// One binding per open project for a window, shown or not, since the rail lists
// them all: its session bridge, `host` snapshot, workspace transport and launch
// path. Releasing a project closes its binding's scope, awaited.

import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Path,
  Scope,
  Stream,
  SubscriptionRef,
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

export interface ProjectBinding {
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
}

export type ProjectBindings = Effect.Success<
  ReturnType<typeof openProjectBindings>
>;

export const openProjectBindings = Effect.fn('desktop.openProjectBindings')(
  function* ({
    host,
    projects,
    draftRequests,
    inFront,
  }: {
    readonly host: DesktopWindowHost;
    readonly projects: DesktopProjectRegistry;
    readonly draftRequests: HostDraftRequests;
    /** The project in front of the user, which the window writes. */
    readonly inFront: SubscriptionRef.SubscriptionRef<DesktopProject | null>;
  }) {
    const { dialogs, previewHost } = host;
    const bindingsScope = yield* Scope.fork(yield* Scope.Scope);
    // A settings command, a sign-in above all, outlives its project's
    // binding: it runs on the window's fork.
    const { fork } = host;
    const bindings = new Map<string, ProjectBinding>();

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
            dialogs: {
              notify: dialogs.notify,
              confirm: dialogs.confirm,
              input: host.prompts.request,
            },
            // The settings body reports their failures, so these show none.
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
      // Each time this project comes in front of the user, past the
      // current value, which `now` answers.
      const gained = SubscriptionRef.changes(inFront).pipe(
        Stream.changesWith((a, b) => a === b),
        Stream.drop(1),
        Stream.filter((shown) => shown === project),
        Stream.map(() => undefined),
      );
      const { bridge, snapshot } = yield* openGuiWindow({
        runs: project,
        roots: project.roots,
        project: project.display,
        // The window is its project: no other folder, and no watcher of its
        // files beside TeXRA's own writes.
        workspaceRoots: () => [],
        workspaceRootsChanged: Stream.never,
        filesChanged: Stream.never,
        focus: {
          now: () => SubscriptionRef.getUnsafe(inFront) === project,
          gained,
        },
        draftRequests,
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
      yield* Effect.forkScoped(
        // The file tree has no watcher: each write tells it to list again.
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
      return { bridge, port, settings, terminals };
    });

    const bind = Effect.fn('bind')(function* (
      project: DesktopProject,
    ): Effect.fn.Return<void, never, TexraProcessServices> {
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
    return {
      get: (key: string) => bindings.get(key),
      bind,
      release,
    };
  },
);
