// What the project rail does across every open project: a row's `+` and `⋯`
// actions, the Files toggle, showing the next waiting task, and reopening a
// collapsed rail when a request lands off screen.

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
  const shown = () => workbenches.get(deps.shell().active);

  function selectProject(key: string): void {
    if (key !== deps.shell().active)
      postToMain({ command: DESKTOP_PROJECT_COMMANDS.SELECT_PROJECT, key });
  }

  /**
   * The off-screen pending requests (by request id) that have already
   * reopened the sidebar once. A user who re-collapses it mid-run must not be
   * fought on every unrelated signal change; only a newly appearing off-screen
   * request (one not in this set) reopens it again, including a new request
   * on a run whose earlier one was answered.
   */
  let sidebarRevealedForRequestIds = new Set<string>();

  return {
    selectProject,

    /** A project row's `+` and `×`: each acts on its own project, and a
     *  new task shows that project. */
    runProjectAction(key: string, action: ProjectAction): void {
      const project = workbenches.get(key);
      switch (action) {
        case 'close':
          postToMain({
            command: DESKTOP_PROJECT_COMMANDS.CLOSE_PROJECT,
            key,
            hasUnsavedChanges: project?.hasUnsavedChanges() ?? false,
          });
          return;
        case 'new-task':
          sessions.act(key, { kind: 'selectNew' });
          return;
      }
    },

    /** Show the next run with a pending request, in any open project: the
     *  one after the run on screen, so repeated use visits each in turn. */
    showNextRequest(projects: readonly RailProject[]): void {
      const waiting = projects.flatMap(({ display, view }) =>
        [...new Set(view.requests.map(({ runId }) => runId))].map((runId) => ({
          key: display.key,
          runId,
        })),
      );
      const { active } = deps.shell();
      const shownProject = projects.find(
        ({ display }) => display.key === active,
      );
      const selected = shownProject && shownRun(shownProject.surface);
      const shownAt = waiting.findIndex(
        ({ key, runId }) => key === active && runId === selected,
      );
      const next = waiting[(shownAt + 1) % waiting.length];
      if (next) sessions.act(next.key, { kind: 'select', runId: next.runId });
    },

    /**
     * Auto-reveals a collapsed sidebar when a pending request lands on a run
     * other than the one on screen, in this project or another. That is the
     * dead-end case: the request card lives on the pending run's own view
     * (one home for the decision), so a collapsed, non-viewed rail leaves
     * nothing to click (per-call workflow review cards land on a
     * child run, not the one the user is watching). The preference belongs
     * to the shown project's surface.
     */
    revealSidebarForOffScreenRequest(
      projects: readonly RailProject[],
      visible: string | undefined,
    ): void {
      const offScreen = new Set<string>();
      let isNewRequest = false;
      for (const project of projects) {
        const selected =
          project.display.key === visible ? shownRun(project.surface) : null;
        for (const { runId, requestId } of project.view.requests) {
          if (runId === selected) continue;
          offScreen.add(requestId);
          if (!sidebarRevealedForRequestIds.has(requestId)) isNewRequest = true;
        }
      }
      sidebarRevealedForRequestIds = offScreen;
      if (!isNewRequest) return;
      const project = shown();
      const state = project?.getState();
      if (state?.sidebarCollapsed) project?.updateState(toggleSidebar(state));
    },
  };
}
