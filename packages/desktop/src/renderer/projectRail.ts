// What the project rail does across every open project.

import { postToMain } from './messageRoutes';
import { shownRun } from '@texra/shared/session/surface';
import type { createSessionSurfaces } from '@ui/progress/sessionSurfaces';

import { DESKTOP_PROJECT_COMMANDS } from '../shared/desktopProjectMessages';
import { toggleSidebar } from '../shared/desktopShellState';
import type { Shell } from './shell';
import type { ProjectAction, RailProject } from './desktopShell';
import type { createProjectWorkbench } from './projectWorkbench';

export function createProjectRail(deps: {
  shell(): Shell;
  sessions: ReturnType<typeof createSessionSurfaces>;
  workbenches: ReadonlyMap<string, ReturnType<typeof createProjectWorkbench>>;
}) {
  const { sessions, workbenches } = deps;
  function selectProject(key: string): void {
    if (key !== deps.shell().active)
      postToMain({ command: DESKTOP_PROJECT_COMMANDS.SELECT_PROJECT, key });
  }

  /** The off-screen requests that have reopened the sidebar already: a user
   *  who collapses it again keeps it so until another arrives. */
  let sidebarRevealedForRequestIds = new Set<string>();

  return {
    selectProject,

    runProjectAction(key: string, action: ProjectAction): void {
      if (action === 'new-task') sessions.act(key, { kind: 'selectNew' });
      else postToMain({ command: DESKTOP_PROJECT_COMMANDS.CLOSE_PROJECT, key });
    },

    /** Show the next run with a pending request, in any open project: the
     *  one after the run on screen, so repeated use visits each in turn. */
    showNextRequest(projects: readonly RailProject[]): void {
      const waiting = projects.flatMap(({ surface, view }) =>
        [...new Set(view.requests.map(({ runId }) => runId))].map((runId) => ({
          key: surface.session,
          runId,
        })),
      );
      const { active } = deps.shell();
      const shown = projects.find(({ surface }) => surface.session === active);
      const selected = shown && shownRun(shown.surface);
      const shownAt = waiting.findIndex(
        ({ key, runId }) => key === active && runId === selected,
      );
      const next = waiting[(shownAt + 1) % waiting.length];
      if (next) sessions.act(next.key, { kind: 'select', runId: next.runId });
    },

    /** Reopens a collapsed sidebar when a request lands on a run other than
     *  the one on screen, which would leave nothing to click: the request's
     *  card is on its own run's view. */
    revealSidebarForOffScreenRequest(
      projects: readonly RailProject[],
      visible: string | undefined,
    ): void {
      const offScreen = new Set<string>();
      let isNewRequest = false;
      for (const { surface, view } of projects) {
        const selected = surface.session === visible ? shownRun(surface) : null;
        for (const { runId, requestId } of view.requests) {
          if (runId === selected) continue;
          offScreen.add(requestId);
          if (!sidebarRevealedForRequestIds.has(requestId)) isNewRequest = true;
        }
      }
      sidebarRevealedForRequestIds = offScreen;
      if (!isNewRequest) return;
      const project = workbenches.get(deps.shell().active);
      const state = project?.getState();
      if (state?.sidebarCollapsed) project?.updateState(toggleSidebar(state));
    },
  };
}
