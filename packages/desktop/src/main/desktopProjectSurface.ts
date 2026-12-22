// The window's project-bound surface: the settings controllers, the settings
// view and the window title of the project the window shows. The session
// bridge and the workbench stay with their project's binding. The surface
// lives in a child of the window's scope, closed and replaced, awaited, when
// the window switches projects.

import { Effect, Exit, Latch, Scope } from 'effect';

import { DESKTOP_SETTINGS_COMMAND } from '../shared/desktopSettingsMessages.js';
import { DESKTOP_WORKSPACE_COMMANDS } from '../shared/desktopWorkspaceMessages.js';
import {
  createDesktopSettingsIpc,
  type DesktopSettingsIpc,
  type DesktopSettingsIpcOptions,
} from './desktopSettingsIpc.js';
import { desktopSignInPresenters } from './desktopSignInPresenters.js';
import { installDesktopWindowTitle } from './desktopWindowTitle.js';
import { desktopSpawner } from './desktopWindows.js';
import {
  scopedFork,
  type ProcessRuntime,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import type { ProjectBindings } from './desktopProjectBindings.js';
import type { DesktopProject } from './desktopProjects.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

export interface ProjectSurface {
  /** The settings surface of the project `key`, while the window is bound
   *  to it. */
  settings(key: string): DesktopSettingsIpc | undefined;
  /** The bound project's, once a project switch in progress has built it. */
  readonly settingsReady: Effect.Effect<DesktopSettingsIpc>;
  /**
   * Bind the window to the project it shows. The old settings IPC is detached
   * first, so an attach that fails partway leaves settings messages
   * unhandled, not routed to a closed project's IPC.
   */
  attach(project: DesktopProject): Effect.Effect<void, never, ProcessServices>;
}

export const openProjectSurface = Effect.fn('desktop.openProjectSurface')(
  function* (options: {
    readonly host: DesktopWindowHost;
    readonly runtime: ProcessRuntime;
    readonly bindings: ProjectBindings;
  }): Effect.fn.Return<ProjectSurface, never, Scope.Scope | ProcessServices> {
    const { host, runtime, bindings } = options;
    const { dialogs, previewHost, prompts } = host;
    const windowScope = yield* Scope.Scope;
    const fork = yield* scopedFork<ProcessServices>();
    let surfaceScope: Scope.Closeable | undefined;
    let settings: (DesktopSettingsIpc & { readonly key: string }) | undefined;
    const attached = Latch.makeUnsafe();
    const settingsReady: Effect.Effect<DesktopSettingsIpc> = Effect.suspend(
      () =>
        settings
          ? Effect.succeed(settings)
          : Effect.andThen(Latch.await(attached), settingsReady),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        settings = undefined;
        Latch.closeUnsafe(attached);
      }),
    );

    const settingsBindingsFor = (
      project: DesktopProject,
    ): DesktopSettingsIpcOptions['bindings'] => {
      const documentBinding = bindings.get(project.key);
      return {
        // The window's dialogs behind the host-neutral port. The renderer
        // overlay answers a prompt it could not deliver with "no answer", so
        // `input` has no failure of its own; the native confirmation fails
        // once the window it anchors to is gone.
        dialogs: {
          notify: dialogs.notify,
          confirm: dialogs.confirm,
          input: prompts.request,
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
            if (bindings.get(project.key) !== documentBinding) return;
            host.post({
              command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_OPEN_COMMAND,
              session: project.key,
              initialCommand: command,
            });
          }),
      };
    };

    const attach = Effect.fn('desktop.attachProject')(function* (
      project: DesktopProject,
    ) {
      const previous = surfaceScope;
      const owner = yield* Scope.fork(windowScope);
      surfaceScope = owner;
      settings = undefined;
      Latch.closeUnsafe(attached);
      if (previous) yield* Scope.close(previous, Exit.void);
      const opened = yield* createDesktopSettingsIpc({
        bindings: settingsBindingsFor(project),
        fork,
        send: (message) =>
          host.post({ command: DESKTOP_SETTINGS_COMMAND, ...message }),
        signInPresentation: {
          // The sign-in flow reports a missing browser itself and falls back
          // to a device code, so the window shows no dialog of its own.
          openSubscriptionSignInUrl: previewHost.openExternal,
          ...desktopSignInPresenters(host.window, previewHost.openExternal),
        },
        roots: project.roots,
        spawn: desktopSpawner(runtime, owner, project.roots.workspace),
      }).pipe(
        Effect.tap(() => installDesktopWindowTitle(host.window, project)),
        Scope.provide(owner),
      );
      settings = { ...opened, key: project.key };
      Latch.openUnsafe(attached);
    });

    return {
      settings: (key) => (key === settings?.key ? settings : undefined),
      settingsReady,
      attach,
    };
  },
);
