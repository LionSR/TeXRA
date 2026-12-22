/**
 * Shared VS Code editor utilities.
 *
 * Provides common helpers for opening and manipulating files in VS Code editors.
 */

import { Effect } from 'effect';
import * as vscode from 'vscode';

import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';

/**
 * Clamp a 1-based line number to a 0-based VS Code line index. Floors first
 * so a fractional line number degrades gracefully instead of producing a
 * fractional index; a no-op for the integer line numbers every caller passes.
 */
function toZeroBasedLine(line: number): number {
  return Math.max(0, Math.floor(line) - 1);
}

/**
 * Build a VS Code range spanning 1-based `startLine` through `endLine`
 * (inclusive, defaults to `startLine`). MAX_SAFE_INTEGER is clamped to the
 * line length by VS Code, so this spans the full text of the last line.
 */
export function lineToRange(
  startLine: number,
  endLine: number = startLine,
): vscode.Range {
  const start = toZeroBasedLine(startLine);
  const end = Math.max(start, toZeroBasedLine(endLine));
  return new vscode.Range(start, 0, end, Number.MAX_SAFE_INTEGER);
}

/**
 * Open a file in a VS Code editor, answering the editor that shows it.
 *
 * A failure is the typed `HostFailed`, so every caller decides for
 * itself what an unopenable file means instead of reading back an absent
 * editor that was warn-logged somewhere else.
 */
export const openFileInEditor = Effect.fn('openFileInEditor')(function* (
  absolutePath: string,
  options: {
    preserveFocus?: boolean;
    /** Open a fresh document in the preview tab, not a permanent one. */
    preview?: boolean;
  } = {},
): Effect.fn.Return<vscode.TextEditor, HostFailed> {
  const { preserveFocus = false, preview = false } = options;
  const uri = vscode.Uri.file(absolutePath);
  // A file already on screen is shown in its own column. The whole address is
  // compared: a diff's old side has the file's path under another scheme.
  const shown = vscode.window.visibleTextEditors.find(
    (editor) => editor.document.uri.toString() === uri.toString(),
  );
  const document =
    shown?.document ??
    (yield* fromHost(
      'openFileInEditor',
      () => vscode.workspace.openTextDocument(uri),
      `Could not open ${uri.fsPath}`,
    ));
  return yield* fromHost(
    'openFileInEditor',
    () =>
      vscode.window.showTextDocument(
        document,
        shown
          ? { viewColumn: shown.viewColumn, preserveFocus }
          : { preview, preserveFocus },
      ),
    `Could not show ${uri.fsPath} in an editor`,
  );
});
