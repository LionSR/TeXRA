// Moving between a window's projects: showing one, closing one, opening a
// folder as one, and jumping to a run in one. Selection changes visibility;
// each project retains its tabs and processes, and only explicit closure
// releases its resources.

import { app } from 'electron';
import { Effect } from 'effect';

import type { RunId } from '@texra-ai/worldline/schemas';
import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
} from '../shared/desktopCommandSurface.js';
import type { ProjectBindings } from './desktopProjectBindings.js';
import {
  openBotProject,
  type DesktopProjectRegistry,
} from './desktopProjects.js';
import { botHome } from './slack/profile.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';
import type { DesktopSpawn } from './desktopWindows.js';

export function createProjectNavigation(options: {
  readonly host: DesktopWindowHost;
  readonly spawn: DesktopSpawn;
  readonly projects: DesktopProjectRegistry;
  readonly bindings: ProjectBindings;
}) {
  const { host, spawn, projects, bindings } = options;
  const projectByKey = (key: string) =>
    projects.state.open.find((project) => project.key === key);
  /** Open a folder as a project and show it. */
  const open = Effect.fn('desktop.openProjectAt')(function* (path: string) {
    const project = yield* projects.open(path);
    if (project !== projects.state.active)
      yield* projects.activate(project.roots.workspace);
  });

  return {
    open,
    openBot: Effect.gen(function* () {
      const project = yield* openBotProject(projects);
      const { run } = yield* botHome(project.session);
      if (project !== projects.state.active)
        yield* projects.activate(project.roots.workspace);
      bindings
        .get(project.key)
        ?.bridge.surfaceAction({ kind: 'select', runId: run?.id ?? null });
    }),
    select: (key: string) =>
      Effect.suspend(() => {
        const project = projectByKey(key);
        if (!project || project === projects.state.active) return Effect.void;
        return projects.activate(project.roots.workspace);
      }),
    /** Show a run of a project, whichever project the window is showing. */
    reveal(key: string, runId: RunId) {
      const project =
        key === projects.fallback.key ? projects.fallback : projectByKey(key);
      if (!project) return;
      spawn(
        host.reported(
          projects
            .activate(project.roots.workspace)
            .pipe(
              Effect.andThen(
                Effect.sync(() =>
                  bindings
                    .get(key)
                    ?.bridge.surfaceAction({ kind: 'select', runId }),
                ),
              ),
            ),
        ),
      );
    },
    /** The renderer reports dirtiness for the addressed project, including a
     *  hidden one. Only explicit closure releases its resources. */
    close: (key: string, hasUnsavedChanges: boolean) =>
      Effect.suspend(() => {
        const project = projectByKey(key);
        if (!project || project.roots.workspace === undefined)
          return Effect.void;
        if (hasUnsavedChanges && !host.dialogs.confirmDiscard())
          return Effect.void;
        return projects.close(project.roots.workspace);
      }),
    openFolder: Effect.fn('desktop.openWorkspaceFolder')(function* () {
      const selectedPath = yield* host.dialogs.pickFolder(
        desktopCommandEntry(DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER).title,
        projects.state.active.roots.workspace ?? app.getPath('home'),
      );
      if (!selectedPath) return;
      yield* open(selectedPath);
    }),
  };
}
