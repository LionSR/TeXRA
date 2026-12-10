/**
 * VS Code view port for {@link ToolEditApprovalController}.
 *
 * Owns what the approval flow needs from the editor: the diff tabs over the
 * copies the controller stages, and reading back what the user typed into
 * the proposed side, which an approval sends with its decision. The diff tab
 * is evidence only: closing it leaves the request pending on its card, where
 * Open diff reopens it.
 */

import { Effect } from 'effect';
import * as vscode from 'vscode';

import { VscodeDiffViewHost } from '@frontend/approval/VscodeDiffViewHost';
import type { ShowBuilt } from '@frontend/latex/openBuild';
import type { ToolEditApprovalHost } from '@texra/controllers/approval/ToolEditApprovalController';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import {
  toolEditDiffLabel,
  UNAPPLIED_TOOL_EDIT,
} from '@ui/copy/toolEditPreview';

/** The editor's view of the tool edits a window's controller stages. */
export const vscodeToolEditApprovalHost = (
  showBuilt: ShowBuilt,
): ToolEditApprovalHost => {
  const diffViewHost = new VscodeDiffViewHost();
  return {
    // A preview's build shows beside the request the user is answering.
    openBuildDisplay: (location) => showBuilt(location, true),
    showDiff: ({ request, originalPath, proposedPath }) =>
      diffViewHost
        .openDiff(originalPath, proposedPath, toolEditDiffLabel(request).title)
        .pipe(
          Effect.andThen(
            request.firstChangedLine === null
              ? Effect.void
              : diffViewHost.revealFirstChange(
                  proposedPath,
                  request.firstChangedLine,
                ),
          ),
        ),
    openProposed: ({ proposedPath }) =>
      fromHost('showTextDocument', () =>
        vscode.window.showTextDocument(vscode.Uri.file(proposedPath), {
          preview: true,
          preserveFocus: true,
        }),
      ).pipe(Effect.asVoid),
    readProposedContent: ({ proposedPath }) =>
      diffViewHost.readProposedContent(proposedPath),
    /** `unapplied` moves to an untitled editor before the diff closes, where
     *  it outlives the files removed under the diff. If it cannot move, the
     *  diff and its files stay, so the user's text is not lost, and the
     *  failure goes to the caller's report. */
    close: (
      { request, originalPath, proposedPath, cleanup },
      unapplied,
      warn,
    ) =>
      (unapplied === undefined
        ? Effect.void
        : diffViewHost
            .keepProposedText(proposedPath, unapplied)
            .pipe(
              Effect.andThen(
                warn(UNAPPLIED_TOOL_EDIT.inEditor(request.relativePath)),
              ),
            )
      ).pipe(
        Effect.andThen(
          diffViewHost.closeDiff(originalPath, proposedPath).pipe(
            // The files go whether the tab close succeeds, fails, or is cut
            // off: at window teardown that RPC can reject or outlive the
            // shutdown phase's deadline, and the files would otherwise stay.
            Effect.ensuring(cleanup),
          ),
        ),
      ),
  };
};
