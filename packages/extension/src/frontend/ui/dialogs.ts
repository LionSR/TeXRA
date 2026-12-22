// Third-party imports
import { Effect } from 'effect';
import * as vscode from 'vscode';

// Local imports - utilities
import {
  fromHost,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import type { OpenFilesDialog } from '@texra/controllers/session/launcherFilePicker';
import type { HostFailed } from '@texra/hosts/uiHosts';
import { withCancellationToken } from '@frontend/hosts/VscodeUiHost';

export function quickPick<T extends vscode.QuickPickItem>(
  items: readonly T[],
  options: vscode.QuickPickOptions,
): Effect.Effect<T | undefined, HostFailed> {
  return withCancellationToken(
    (token) => vscode.window.showQuickPick(items, options, token),
    (cause) => hostFailed('quickPick', cause),
  );
}

/** VS Code's dialog that opens several files, behind the app's launcher
 *  picker (`pickLauncherFiles`). */
export const openFilesDialog: OpenFilesDialog = (options) =>
  fromHost('openFilesDialog', async () =>
    vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFiles: true,
      canSelectFolders: false,
      title: options.title,
      defaultUri: vscode.Uri.file(options.defaultPath),
      filters: Object.fromEntries(
        options.filters.map(({ name, extensions }) => [name, [...extensions]]),
      ),
    }),
  ).pipe(Effect.map((picked) => picked?.map((uri) => uri.fsPath)));
