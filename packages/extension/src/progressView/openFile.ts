// Third-party imports
import { Effect } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { vscodeOpener } from '@frontend/hosts/VscodeExternalOpener';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { openFileInEditor } from '@frontend/vscode/vscodeEditor';

/** Open `absolutePath` in the preview editor with the cursor on `line`. */
function openInEditor(absolutePath: string, line: number) {
  return openFileInEditor(absolutePath, { preview: true }).pipe(
    Effect.map((editor) => {
      const pos = new vscode.Position(line - 1, 0);
      editor.revealRange(
        new vscode.Range(pos, pos),
        vscode.TextEditorRevealType.InCenter,
      );
      editor.selection = new vscode.Selection(pos, pos);
    }),
  );
}

/** Open `absolutePath`, at `line` when one is named. A failure is the
 *  caller's to log: the host request that asked names it once. */
export function openFile(absolutePath: string, line?: number) {
  const opened: Effect.Effect<unknown, Error> =
    line !== undefined && line > 0
      ? openInEditor(absolutePath, line)
      : executeVscodeCommand('vscode.open', vscode.Uri.file(absolutePath));
  return Effect.asVoid(opened);
}

/** Open the folder itself in the system's file manager. */
export const openDirectory = (directory: string) =>
  vscodeOpener.openExternal(vscode.Uri.file(directory).toString());
