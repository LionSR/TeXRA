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

/** Find the already-visible editor for `uri`, if any. The whole address is
 *  compared: a diff's old side has the file's path under another scheme. */
function findVisibleEditor(uri: vscode.Uri): vscode.TextEditor | undefined {
  return vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri.toString(),
  );
}

/** Show `document`, reporting VS Code's refusal. */
function showTextDocument(
  uri: vscode.Uri,
  document: vscode.TextDocument,
  options: vscode.TextDocumentShowOptions,
): Effect.Effect<vscode.TextEditor, HostFailed> {
  return fromHost(
    'openFileInEditor',
    () => vscode.window.showTextDocument(document, options),
    `Could not show ${uri.fsPath} in an editor`,
  );
}

/**
 * Show `existingEditor`'s document in its own column if one is already open
 * for `uri`, otherwise open and show `uri` fresh.
 */
function showDocument(
  uri: vscode.Uri,
  existingEditor: vscode.TextEditor | undefined,
  preserveFocus: boolean,
  preview: boolean,
): Effect.Effect<vscode.TextEditor, HostFailed> {
  if (existingEditor) {
    return showTextDocument(uri, existingEditor.document, {
      viewColumn: existingEditor.viewColumn,
      preserveFocus,
    });
  }
  return Effect.gen(function* () {
    const document = yield* fromHost(
      'openFileInEditor',
      () => vscode.workspace.openTextDocument(uri),
      `Could not open ${uri.fsPath}`,
    );
    return yield* showTextDocument(uri, document, {
      preview,
      preserveFocus,
    });
  });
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
  const uri = vscode.Uri.file(absolutePath);
  return yield* showDocument(
    uri,
    findVisibleEditor(uri),
    options.preserveFocus ?? false,
    options.preview ?? false,
  );
});
