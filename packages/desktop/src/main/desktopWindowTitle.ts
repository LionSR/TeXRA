import { type BrowserWindow } from 'electron';
import { Effect, FiberHandle, Stream } from 'effect';
import {
  sessionActivity,
  type SessionTitleState,
} from '@texra-ai/worldline/schemas';
import { runStatusLabel } from '@ui/copy/runStatus';
import { formatSessionTitle, NATIVE_WINDOW_TITLE } from '@ui/copy/sessionTitle';
import type { Session } from '@texra-ai/worldline';

type DesktopTitleProject = {
  readonly session: {
    readonly view: Pick<Session['view'], 'current' | 'activity'>;
  };
  /** No workspace for the no-workspace session, whose title names no
   *  project. */
  readonly roots: { readonly workspace: string | undefined };
  readonly display: { readonly name: string };
};

type DesktopTitleWindow = Pick<
  BrowserWindow,
  'isDestroyed' | 'setTitle' | 'webContents'
>;

/** What the title says of each state; an idle session goes unmarked. */
const STATE_MARKER: Readonly<Record<SessionTitleState, string | undefined>> = {
  idle: undefined,
  running: runStatusLabel('running'),
  approval: runStatusLabel('waitingOnUser'),
};

function windowTitle(project: DesktopTitleProject): string {
  return formatSessionTitle(
    project.roots.workspace === undefined ? undefined : project.display.name,
    STATE_MARKER[sessionActivity(project.session.view.current().listing)],
    NATIVE_WINDOW_TITLE,
  );
}

/**
 * Keep the window's title on the project last given to the answered function.
 * Renderer titles cannot replace this host-owned projection.
 */
export const openDesktopWindowTitle = Effect.fn('desktop.openWindowTitle')(
  function* (window: DesktopTitleWindow) {
    const preventRendererTitle = (event: { preventDefault(): void }): void => {
      event.preventDefault();
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        window.webContents.on('page-title-updated', preventRendererTitle);
      }),
      () =>
        Effect.sync(() => {
          // The getter itself throws once Electron destroys the window.
          if (window.isDestroyed()) return;
          if (!window.webContents.isDestroyed()) {
            window.webContents.removeListener(
              'page-title-updated',
              preventRendererTitle,
            );
          }
        }),
    );
    const following = yield* FiberHandle.make<void>();
    return (project: DesktopTitleProject): Effect.Effect<void> =>
      FiberHandle.run(
        following,
        project.session.view.activity.pipe(
          Stream.map(() => windowTitle(project)),
          Stream.changes,
          Stream.runForEach((title) =>
            Effect.sync(() => {
              if (!window.isDestroyed()) window.setTitle(title);
            }),
          ),
          Effect.catchDefect((defect) =>
            Effect.logWarning(
              'The window title stopped following its session',
            ).pipe(Effect.annotateLogs({ data: defect })),
          ),
        ),
      );
  },
);
