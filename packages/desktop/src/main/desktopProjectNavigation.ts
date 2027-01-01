// Moving between a window's projects. Selection changes only what shows; an
// explicit close releases a project's resources.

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
  type DesktopProject,
  type DesktopProjectRegistry,
} from './desktopProjects.js';
import { botHome } from './slack/profile.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

export function createProjectNavigation(options: {
  readonly host: DesktopWindowHost;
  readonly projects: DesktopProjectRegistry;
  readonly bindings: ProjectBindings;
}) {
  const { host, projects, bindings } = options;
  const projectByKey = (key: string) =>
    projects.state.open.find((project) => project.key === key);
  /** Show a project with `runId` selected in it, or no run. */
  const showRun = (project: DesktopProject, runId: RunId | null) =>
    Effect.andThen(
      projects.activate(project.roots.workspace),
      Effect.sync(() =>
        bindings
          .get(project.key)
          ?.bridge.surfaceAction({ kind: 'select', runId }),
      ),
    );

  return {
    openBot: Effect.gen(function* () {
      const project = yield* openBotProject(projects);
      const { run } = yield* botHome(project.session);
      yield* showRun(project, run?.id ?? null);
    }),
    select: (key: string) =>
      Effect.suspend(() => {
        const project = projectByKey(key);
        return project
          ? projects.activate(project.roots.workspace)
          : Effect.void;
      }),
    reveal(key: string, runId: RunId) {
      const project =
        key === projects.fallback.key ? projects.fallback : projectByKey(key);
      if (project) host.fork(host.reported(showRun(project, runId)));
    },
    close: (key: string) =>
      Effect.suspend(() => {
        const root = projectByKey(key)?.roots.workspace;
        return root === undefined
          ? Effect.void
          : projects.close(root, (project) =>
              Effect.map(
                host.prompts.hasUnsavedChanges(project.key),
                (unsaved) => unsaved !== true || host.dialogs.confirmDiscard(),
              ),
            );
      }),
    openFolder: Effect.fn('desktop.openWorkspaceFolder')(function* () {
      const selectedPath = yield* host.dialogs.pickFolder(
        desktopCommandEntry(DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER).title,
        projects.state.active.roots.workspace ?? app.getPath('home'),
      );
      if (!selectedPath) return;
      yield* projects.show(selectedPath);
    }),
  };
}
