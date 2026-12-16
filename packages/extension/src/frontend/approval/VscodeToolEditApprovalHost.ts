/**
 * VS Code view port for {@link ToolEditApprovalController}.
 *
 * Owns what the approval flow needs from the editor: the diff tabs over the
 * copies the controller stages, and reading back what the user typed into
 * the proposed side, which an approval sends with its decision. The diff tab
 * is evidence only: closing it leaves the request pending on its card, where
 * Open diff reopens it.
 */

import { Effect, FileSystem, Option } from 'effect';
import * as vscode from 'vscode';

import type { ToolEditApprovalHost } from '@texra/controllers/approval/ToolEditApprovalController';
import {
  fromHost,
  hostFailure,
  type RequestRejection,
} from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';
import {
  toolEditDiffLabel,
  UNAPPLIED_TOOL_EDIT,
} from '@ui/copy/toolEditPreview';

import { firstEventOrTimeout } from '../vscode/vscodeEvents';

/** How long a reveal waits for the diff's proposed side to become visible. */
const REVEAL_TIMEOUT_MS = 1500;

/**
 * The failure of a `vscode.*` call this host lifted through `fromHost`: the
 * host's own rejection, tagged with the capability that raised it.
 */
type EditorCallFailed = HostFailed | RequestRejection;

/**
 * The file URI a tab input surfaces, or null when the tab shows no single
 * file. `closeDiff` uses it to find the tabs showing a diff's files.
 */
function tabInputFileUri(tab: vscode.Tab): vscode.Uri | null {
  const input = tab.input;
  if (input instanceof vscode.TabInputText) return input.uri;
  if (input instanceof vscode.TabInputTextDiff) return input.modified;
  return null;
}

/** The proposed side's open document, if the editor holds one. */
function proposedDocument(
  proposedPath: string,
): vscode.TextDocument | undefined {
  const proposedUri = vscode.Uri.file(proposedPath).toString();
  return vscode.workspace.textDocuments.find(
    (doc) => doc.uri.toString() === proposedUri,
  );
}

function openDiff(
  originalPath: string,
  proposedPath: string,
  title: string,
): Effect.Effect<void, EditorCallFailed> {
  return fromHost('vscode.diff', () =>
    vscode.commands.executeCommand(
      'vscode.diff',
      vscode.Uri.file(originalPath),
      vscode.Uri.file(proposedPath),
      title,
      { preserveFocus: true } satisfies vscode.TextDocumentShowOptions,
    ),
  ).pipe(Effect.asVoid);
}

function closeDiff(
  originalPath: string,
  proposedPath: string,
): Effect.Effect<void, EditorCallFailed> {
  return Effect.suspend(() => {
    const originalUri = vscode.Uri.file(originalPath).toString();
    const proposedUri = vscode.Uri.file(proposedPath).toString();

    const tabsToClose = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter((tab) => {
        const input = tab.input;
        if (input instanceof vscode.TabInputTextDiff) {
          // Require an exact pair match so we never close an unrelated diff
          // that merely shares one side, nor a tab whose sides are swapped.
          return (
            input.original.toString() === originalUri &&
            input.modified.toString() === proposedUri
          );
        }
        const uriString = tabInputFileUri(tab)?.toString();
        return uriString === originalUri || uriString === proposedUri;
      });

    if (tabsToClose.length === 0) return Effect.void;
    return fromHost('tabGroups.close', () =>
      vscode.window.tabGroups.close(tabsToClose),
    ).pipe(Effect.asVoid);
  });
}

function revealFirstChange(
  proposedPath: string,
  line: number,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    const targetUri = vscode.Uri.file(proposedPath).toString();
    const position = new vscode.Position(line, 0);

    const tryReveal = () => {
      const editor = vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document.uri.toString() === targetUri,
      );

      if (!editor) {
        return false;
      }

      editor.selections = [new vscode.Selection(position, position)];
      editor.revealRange(
        new vscode.Range(position, position),
        vscode.TextEditorRevealType.InCenter,
      );
      return true;
    };

    if (tryReveal()) {
      return Effect.void;
    }

    // The proposed side may not be visible yet: wait for the visibility
    // change that lets the reveal land, and try once more if the wait times
    // out.
    return firstEventOrTimeout<void>(
      (report) =>
        vscode.window.onDidChangeVisibleTextEditors(() => {
          if (tryReveal()) report(undefined);
        }),
      REVEAL_TIMEOUT_MS,
    ).pipe(
      Effect.flatMap((revealed) =>
        Option.isNone(revealed)
          ? Effect.sync(() => {
              tryReveal();
            })
          : Effect.void,
      ),
    );
  });
}

/**
 * Open `text`, the proposed side as the user left it, in an untitled
 * editor of its own, where it outlives the diff. The proposed side's
 * buffer is then saved, so closing the diff does not ask about a file
 * that is about to be removed.
 */
function keepProposedText(
  proposedPath: string,
  text: string,
): Effect.Effect<void, EditorCallFailed> {
  return Effect.gen(function* () {
    const proposed = proposedDocument(proposedPath);
    const copy = yield* fromHost('openTextDocument', () =>
      vscode.workspace.openTextDocument({
        content: text,
        language: proposed?.languageId,
      }),
    );
    yield* fromHost('showTextDocument', () =>
      vscode.window.showTextDocument(copy, {
        preview: false,
        preserveFocus: true,
      }),
    );
    if (proposed?.isDirty === true)
      yield* fromHost('saveProposed', () => proposed.save());
  });
}

/** The editor's view of the tool edits a window's controller stages. */
export const vscodeToolEditApprovalHost = (
  openBuildDisplay: ToolEditApprovalHost['openBuildDisplay'],
): ToolEditApprovalHost => ({
  openBuildDisplay,
  showDiff: ({ request, stage }) =>
    Effect.gen(function* () {
      const { originalPath, proposedPath } = yield* stage;
      yield* openDiff(
        originalPath,
        proposedPath,
        toolEditDiffLabel(request).title,
      );
      if (request.firstChangedLine !== null)
        yield* revealFirstChange(proposedPath, request.firstChangedLine);
    }),
  openProposed: (proposedPath) =>
    fromHost('showTextDocument', () =>
      vscode.window.showTextDocument(vscode.Uri.file(proposedPath), {
        preview: true,
        preserveFocus: true,
      }),
    ).pipe(Effect.asVoid),
  readProposedContent: (proposedPath) =>
    Effect.suspend(() => {
      const openDocument = proposedDocument(proposedPath);
      return openDocument
        ? Effect.succeed(openDocument.getText())
        : FileSystem.FileSystem.use((fs) =>
            fs.readFileString(proposedPath),
          ).pipe(
            Effect.mapError((cause) =>
              hostFailure('readProposedContent', cause),
            ),
          );
    }),
  /** `unapplied` moves to an untitled editor before the diff closes, where
   *  it outlives the files removed under the diff. If it cannot move, the
   *  diff and its files stay, so the user's text is not lost, and the
   *  failure goes to the caller's report. */
  close: (request, staged, unapplied, warn) => {
    if (!staged) return Effect.void;
    const { originalPath, proposedPath, cleanup } = staged;
    return (
      unapplied === undefined
        ? Effect.void
        : keepProposedText(proposedPath, unapplied).pipe(
            Effect.andThen(
              warn(UNAPPLIED_TOOL_EDIT.inEditor(request.relativePath)),
            ),
          )
    ).pipe(
      Effect.andThen(
        closeDiff(originalPath, proposedPath).pipe(
          // The files go whether the tab close succeeds, fails, or is cut
          // off: at window teardown that RPC can reject or outlive the
          // shutdown phase's deadline, and the files would otherwise stay.
          Effect.ensuring(cleanup),
        ),
      ),
    );
  },
});
