/**
 * Desktop view port for {@link ToolEditApprovalController}.
 *
 * The renderer opens a request's staged copies through the window's diff and
 * file viewers, and an approval reads the user's edits back from the
 * proposed copy on disk, where the editor the desktop opened it in saved
 * them.
 */

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - types
import type { DiffLabel, HostFailed } from '@texra/hosts/uiHosts';
import type { ToolEditApprovalHost } from '@texra/controllers/approval/ToolEditApprovalController';
import type { BuildDisplayFn } from '@texra/controllers/approval/latexPreview';
import { hostFailure } from '@texra/controllers/session/hostCallFailure';
import {
  toolEditDiffLabel,
  UNAPPLIED_TOOL_EDIT,
} from '@ui/copy/toolEditPreview';

interface DesktopToolEditApprovalUi {
  /** Open a staged copy in the OS's application for it. */
  openPath(
    filePath: string,
  ): Effect.Effect<void, HostFailed, FileSystem.FileSystem>;
  openBuildDisplay: BuildDisplayFn;
  /**
   * Show the staged diff under `previewId`, the key `closeDiff` below closes
   * it by. Each request names its own preview, so the Review workbench can
   * tell one request's diff from another's.
   */
  openDiff(
    originalPath: string,
    proposedPath: string,
    label: DiffLabel,
    previewId: string,
  ): Effect.Effect<void, Error, FileSystem.FileSystem>;
  /**
   * Take this request's staged diff off the Review workbench and nothing
   * else: an answer here must not dismiss another request's pending preview
   * or an unrelated review, whichever of them the user is looking at.
   */
  closeDiff(previewId: string): Effect.Effect<void, never>;
}

/** The desktop window's view of the tool edits its controller stages. */
export const desktopToolEditApprovalHost = (
  ui: DesktopToolEditApprovalUi,
): ToolEditApprovalHost => ({
  openBuildDisplay: ui.openBuildDisplay,
  showDiff: ({ request, originalPath, proposedPath }) =>
    ui
      .openDiff(
        originalPath,
        proposedPath,
        toolEditDiffLabel(request),
        request.requestId,
      )
      .pipe(
        Effect.mapError((cause) => hostFailure('approval.openDiff', cause)),
      ),
  openProposed: ({ proposedPath }) => ui.openPath(proposedPath),
  readProposedContent: ({ proposedPath }) =>
    FileSystem.FileSystem.use((fs) => fs.readFileString(proposedPath)).pipe(
      Effect.mapError((cause) => hostFailure('approval.readProposed', cause)),
    ),
  /**
   * Close the view before the files behind it go, in that order. The close
   * names this request's preview, so a request answered while the user reads
   * another diff takes only its own off the Review workbench. `unapplied` is
   * the proposed copy as the user's editor saved it: that file stays where
   * the editor has it open, and only the original beside it goes.
   */
  close: ({ request, originalPath, proposedPath, cleanup }, unapplied, warn) =>
    (unapplied === undefined
      ? Effect.void
      : warn(UNAPPLIED_TOOL_EDIT.inFile(request.relativePath, proposedPath))
    ).pipe(
      Effect.andThen(ui.closeDiff(request.requestId)),
      Effect.andThen(
        unapplied === undefined
          ? cleanup
          : FileSystem.FileSystem.use((fs) =>
              fs.remove(originalPath, { force: true }),
            ).pipe(
              Effect.mapError((cause) =>
                hostFailure('approval.removeOriginal', cause),
              ),
            ),
      ),
    ),
});
