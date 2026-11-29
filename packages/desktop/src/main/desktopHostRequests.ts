// The desktop's half of a project's window (`openGuiWindow`): every
// capability a surface asks its host for, mapped onto the window's dialogs,
// the preview host, the file pickers, its settings view, and the project's
// launch path. Its dialogs name the project, since the window may be showing
// another, and a file or build it opens for a run shows its failure in the
// window. It has no editor, no pop-out and no getting-started commands, so
// the shared body refuses those requests and shows no getting-started card.
// Its window holds several projects, so it opens the folders the welcome
// page found.

import { Effect } from 'effect';
import {
  withProcessServices,
  type ProcessRuntime,
} from '@texra-ai/worldline/host';
import { Rejected } from '@texra-ai/worldline/schemas';

import {
  hostFailure,
  openLink,
} from '@texra/controllers/session/hostCallFailure';
import type { GuiWindowHost } from '@texra/controllers/session/openGuiWindow';

import {
  DESKTOP_DOCS_URL,
  postDesktopSettingsView,
} from '../shared/desktopCommandSurface.js';
import type { DesktopSettingsIpc } from './desktopSettingsIpc.js';
import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

interface DesktopHostRequestsOptions {
  window: DesktopWindowHost;
  project: DesktopProject;
  runtime: ProcessRuntime;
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
  const { dialogs, previewHost, presented } = window;
  const name = project.display.name;
  /** A file in the OS's application for it, its failure shown in the
   *  window; the `HostFailed` carries the wording out unchanged. */
  const openPath = (filePath: string) =>
    presented(previewHost.openPath(filePath));
  return {
    notify: (level, message) => dialogs.notify(level, message, name),
    ask: (level, message, labels) => dialogs.ask(level, message, labels, name),
    // The OS takes the file; a line has nowhere to go.
    openPath: (file) => openPath(file),
    openFiles: window.openFileDialog,
    openSettings: (target) =>
      Effect.sync(() => postDesktopSettingsView(window.post, target)),
    // Only the "ask the user for a key" step is host-specific: on the
    // desktop that means opening the Models tab rather than a modal
    // prompt.
    setApiKey: () =>
      Effect.sync(() => postDesktopSettingsView(window.post, 'models/keys')),
    openExternal: (url) => window.openExternalUrl(url),
    onboarding: {
      signInChatGpt: Effect.suspend(() => {
        const settings = options.settings();
        return settings
          ? settings
              .signInSubscription('chatgpt')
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
      // The desktop has no walkthrough of its own: the welcome page's "Open
      // walkthrough" opens the desktop docs, as the other links open.
      openGettingStarted: Effect.suspend(() =>
        openLink(window.openExternalUrl, DESKTOP_DOCS_URL),
      ),
    },
    // A folder that opens joins the rail. Showing one asks the registry for
    // it by the same path, which answers the project already open.
    projects: {
      open: (root) =>
        options.projects.open(root).pipe(
          Effect.asVoid,
          Effect.mapError((cause) => hostFailure('projects.open', cause)),
        ),
      show: (root) =>
        options.projects.open(root).pipe(
          Effect.flatMap((opened) =>
            options.projects.activate(opened.roots.workspace),
          ),
          Effect.mapError((cause) => hostFailure('projects.show', cause)),
        ),
    },
    // A TeX file is built into the PDF tab and any other file goes to the
    // OS. The build takes this window's file services from the runtime's
    // context, which the session that forks it does not carry.
    openFile: (data) =>
      withProcessServices(
        options.runtime,
        presented(previewHost.openBuildDisplayIn(project.roots)(data.location)),
      ),
    window: {},
    runs: {
      // The progress surface is always on screen in the desktop window.
      revealProgress: () => Effect.void,
      showRunView: () => Effect.void,
    },
    openDirectory: openPath,
    export: {
      pickFormat: dialogs.pickTranscriptExportFormat(name),
      openPath: (filePath: string) => openPath(filePath),
    },
  };
};
