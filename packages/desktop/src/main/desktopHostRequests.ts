// The desktop's half of a project's window (`openGuiWindow`): every
// capability a surface asks its host for, mapped onto the window's dialogs,
// the preview host, the file pickers, its settings view, and the project's
// launch path. Its dialogs name the project, since the window may be showing
// another. It has no
// editor, no pop-out and no getting-started commands, so
// the shared body refuses those requests and shows no getting-started card.
// Its window holds several projects, so it opens the folders the welcome
// page found.

import path from 'node:path';

import { type Context, Effect } from 'effect';
import type { ProcessServices } from '@texra-ai/worldline/host';
import { Rejected } from '@texra-ai/worldline/schemas';

import { coordinateProjects } from '@texra/tools/CoordinateTool';
import { hostFailure } from '@texra/controllers/session/hostCallFailure';
import type { GuiWindowHost } from '@texra/controllers/session/openGuiWindow';
import { finishedEditTitle } from '@ui/copy/toolEditPreview';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';

import { postDesktopSettingsView } from '../shared/desktopCommandSurface.js';
import { DESKTOP_DIFF_COMMANDS } from '../shared/desktopDiffMessages.js';
import type { DesktopSettingsIpc } from './desktopSettingsIpc.js';
import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

interface DesktopHostRequestsOptions {
  readonly services: Context.Context<
    | Effect.Services<ReturnType<DesktopProjectRegistry['open']>>
    | Effect.Services<ReturnType<DesktopProjectRegistry['slack']['call']>>
  >;
  readonly runSetup: Effect.Effect<void, Error, ProcessServices>;
  window: DesktopWindowHost;
  project: DesktopProject;
  projects: DesktopProjectRegistry;
  /** The window's settings surface, absent while the window switches
   *  projects; the welcome page's sign-in goes through it. */
  settings(): DesktopSettingsIpc | undefined;
}

/** The desktop's half of a project's window, for the window's scope. */
export const createDesktopHostRequests = (
  options: DesktopHostRequestsOptions,
): GuiWindowHost => {
  const { window, project } = options;
  const { dialogs, previewHost, prompts } = window;
  const name = project.display.name;
  const open = (root: string, show: boolean) =>
    options.projects.open(root).pipe(
      Effect.flatMap((opened) =>
        show ? options.projects.activate(opened.roots.workspace) : Effect.void,
      ),
      Effect.mapError((cause) =>
        hostFailure(show ? 'projects.show' : 'projects.open', cause),
      ),
    );
  return {
    notify: (level, message) => dialogs.notify(level, message, name),
    ask: (level, message, labels) => dialogs.ask(level, message, labels, name),
    // A PDF opens in the project's reader tab, beside the conversation. The
    // OS takes any other file; a line has nowhere to go.
    openPath: (file) =>
      path.extname(file).toLowerCase() === '.pdf'
        ? Effect.sync(() => previewHost.showPdf(project.roots.storage, file))
        : previewHost.openPath(file),
    // One review per file: opening the file's next edit replaces it.
    showEdit: (edit) =>
      Effect.sync(() =>
        window.post({
          command: DESKTOP_DIFF_COMMANDS.SHOW_DIFF,
          session: project.roots.storage,
          previewId: `edit:${edit.absolutePath}`,
          title: finishedEditTitle(edit.path),
          displayPath: edit.path,
          originalText: edit.before,
          proposedText: edit.now,
          additions: edit.lineChanges.added,
          deletions: edit.lineChanges.removed,
          language: monacoLanguageForPath(edit.absolutePath),
        }),
      ),
    openFiles: dialogs.openFiles,
    openSettings: (target) =>
      Effect.sync(() => postDesktopSettingsView(window.post, target)),
    // Only the "ask the user for a key" step is host-specific: on the
    // desktop that means opening the Models tab rather than a modal
    // prompt.
    setApiKey: Effect.sync(() =>
      postDesktopSettingsView(window.post, 'models/keys'),
    ),
    openExternal: previewHost.openExternal,
    onboarding: {
      signInSubscription: (provider) =>
        Effect.suspend(() => {
          const settings = options.settings();
          return settings
            ? settings
                .signInSubscription(provider)
                .pipe(
                  Effect.mapError((cause) =>
                    hostFailure('settings.signInSubscription', cause),
                  ),
                )
            : Effect.fail(
                new Rejected({
                  reason: 'Settings are still loading. Try again in a moment.',
                }),
              );
        }),
    },
    // A folder that opens joins the rail. Showing one asks the registry for
    // it by the same path, which answers the project already open.
    projects: {
      runSetup: options.runSetup.pipe(
        Effect.mapError((cause) => hostFailure('projects.runSetup', cause)),
      ),
      openFolders: () =>
        options.projects.state.open.flatMap(
          ({ roots }) => roots.workspace ?? [],
        ),
      open: (root) => open(root, false),
      show: (root) => open(root, true),
    },
    window: project.display.bot
      ? {
          coordinate: (request) =>
            coordinateProjects(
              project.session,
              {
                sessions: () =>
                  options.projects.state.open.map(({ session }) => session),
                active: () => options.projects.state.active.roots.workspace,
                recent: () => options.projects.state.recent,
                remembered: options.projects.remembered,
                review: (caller, view, review) =>
                  options.projects.slack.review(
                    caller,
                    view,
                    review,
                    prompts.reviewBot,
                  ),
                slack: (caller, view, request) =>
                  options.projects.slack.call(
                    caller,
                    view,
                    request,
                    prompts.reviewBot,
                  ),
                open,
                close: (root, session, safe) =>
                  options.projects.close(root, (target) =>
                    Effect.gen(function* () {
                      if (target.session !== session)
                        return yield* new Rejected({
                          reason:
                            'The project was reopened before confirmation.',
                        });
                      yield* prompts.checkProjectClean(target.key);
                      if (!safe())
                        return yield* new Rejected({
                          reason:
                            'The project or its tasks changed before closure.',
                        });
                    }),
                  ),
              },
              request,
            ).pipe(Effect.provideContext(options.services)),
        }
      : {},
    runs: {
      // The progress surface is always on screen in the desktop window.
      revealProgress: () => Effect.void,
      showRunView: () => Effect.void,
    },
    // The OS opens a folder in its file manager.
    openDirectory: previewHost.openPath,
    pickExportFormat: dialogs.pickTranscriptExportFormat(name),
  };
};
