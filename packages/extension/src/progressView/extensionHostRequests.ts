/**
 * The extension's half of its window (`openGuiWindow`): the verbs this host
 * performs, bound onto VS Code's commands, editors, pickers, and dialogs.
 */
import { Effect } from 'effect';

import { type WorkspaceRoots } from '@texra-ai/worldline';
import { type ProcessServices } from '@texra-ai/worldline/host';
import { cloneOverleafProject } from '@commands/git/gitCommands';
import { downloadArXivSource } from '@commands/latex/arXivCommands';
import { vscodeOpener } from '@frontend/hosts/VscodeExternalOpener';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { openFilesDialog, quickPick } from '@frontend/ui/dialogs';
import type { GettingStartedAction } from '@texra/shared/session/hostRequest';
import type { HostFailed } from '@texra/hosts/uiHosts';

import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import {
  hostFailure,
  type RequestRejection,
} from '@texra/controllers/session/hostCallFailure';
import type { GuiWindowHost } from '@texra/controllers/session/openGuiWindow';

// Local file imports
import type { SettingsViewProvider } from '../settingsView/SettingsViewProvider';
import { openDirectory, openFile } from '@frontend/vscode/openFile';

export interface ExtensionHostRequestsOptions {
  readonly roots: WorkspaceRoots;
  readonly settings: Pick<
    SettingsViewProvider,
    'showSettingsView' | 'signInSubscription'
  >;
}

/** One of this extension's own command handlers, or a VS Code command, run
 *  in the handler's fiber, its failure named for the command. */
function runHandler<A, E, R>(
  command: string,
  handler: Effect.Effect<A, E, R>,
): Effect.Effect<A, HostFailed | RequestRejection, R> {
  return Effect.mapError(handler, (cause) => hostFailure(command, cause));
}

/** This window's verbs, all but those that act on the view itself, which are
 *  bound where the view is built. */
export function createExtensionHostRequests(
  options: ExtensionHostRequestsOptions,
): Omit<GuiWindowHost, 'window' | 'runs' | 'placement' | 'showEdit'> {
  const { roots } = options;

  const gettingStarted = (
    action: GettingStartedAction,
  ): Effect.Effect<void, Error, ProcessServices> => {
    switch (action) {
      case 'cloneOverleaf':
        return cloneOverleafProject(roots);
      case 'downloadArxiv':
        return downloadArXivSource(roots);
    }
  };

  return {
    notify: vscodeUi.notify,
    ask: vscodeUi.ask,
    openPath: (file, line) => runHandler('openFile', openFile(file, line)),
    openFiles: openFilesDialog,
    openSettings: (target) =>
      runHandler('openSettings', options.settings.showSettingsView(target)),
    openExternal: (url) => vscodeOpener.openExternal(url),
    signInSubscription: (provider) =>
      runHandler(
        'signInSubscription',
        options.settings.signInSubscription(provider),
      ),
    gettingStarted: (action) =>
      Effect.asVoid(runHandler(action, gettingStarted(action))),
    openDirectory,
    pickExportFormat: quickPick(TRANSCRIPT_EXPORT_COPY.formats, {
      title: TRANSCRIPT_EXPORT_COPY.pick.title,
      placeHolder: TRANSCRIPT_EXPORT_COPY.pick.prompt,
      ignoreFocusOut: true,
    }).pipe(Effect.map((choice) => choice?.format)),
  };
}
