/**
 * Desktop preview port for {@link ToolEditApprovalController}.
 *
 * Each request gets its own temp directory; the renderer opens the staged
 * copies through the window's diff and file viewers, and an approval reads
 * the user's edits back from the proposed copy on disk, where the editor
 * the desktop opened it in saved them.
 */

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - types
import type { DiffLabel, HostFailed } from '@texra/hosts/uiHosts';
import { toolEditDiffLabel } from '@ui/copy/toolEditPreview';
import type {
  ToolEditApprovalHost,
  ToolEditPreview,
  ToolEditPreviewRequest,
} from '@texra/controllers/approval/ToolEditApprovalController';
import { hostFailure } from '@texra/controllers/session/hostCallFailure';
import type { BuildDisplayFn } from '@texra/controllers/approval/latexPreview';
import {
  type ApprovalTempFiles,
  stageApprovalFiles,
} from '@texra/controllers/approval/tempFileManager';
import { UNAPPLIED_TOOL_EDIT } from '@ui/copy/toolEditPreview';

import { type HostCommandFailure } from '@texra/controllers/session/hostCallFailure';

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

export class DesktopToolEditApprovalHost implements ToolEditApprovalHost {
  private readonly ui: DesktopToolEditApprovalUi;
  constructor(ui: DesktopToolEditApprovalUi) {
    this.ui = ui;
  }

  get openBuildDisplay(): BuildDisplayFn {
    return this.ui.openBuildDisplay;
  }

  stagePreview(
    request: ToolEditPreviewRequest,
    warn: (message: string) => Effect.Effect<void>,
  ): Effect.Effect<ToolEditPreview, HostCommandFailure, FileSystem.FileSystem> {
    return stageApprovalFiles(request).pipe(
      Effect.map(
        (staged) => new DesktopToolEditPreview(this.ui, request, staged, warn),
      ),
    );
  }
}

class DesktopToolEditPreview implements ToolEditPreview {
  private readonly ui: DesktopToolEditApprovalUi;
  private readonly request: ToolEditPreviewRequest;
  private readonly staged: ApprovalTempFiles;
  private readonly warn: (message: string) => Effect.Effect<void>;
  constructor(
    ui: DesktopToolEditApprovalUi,
    request: ToolEditPreviewRequest,
    staged: ApprovalTempFiles,
    warn: (message: string) => Effect.Effect<void>,
  ) {
    this.ui = ui;
    this.request = request;
    this.staged = staged;
    this.warn = warn;
  }

  get originalPath(): string {
    return this.staged.originalPath;
  }

  get proposedPath(): string {
    return this.staged.proposedPath;
  }

  showDiff(): Effect.Effect<void, HostCommandFailure, FileSystem.FileSystem> {
    return this.ui
      .openDiff(
        this.staged.originalPath,
        this.staged.proposedPath,
        toolEditDiffLabel(this.request),
        this.request.requestId,
      )
      .pipe(
        Effect.mapError((cause) => hostFailure('approval.openDiff', cause)),
      );
  }

  openProposed(): Effect.Effect<
    void,
    HostCommandFailure,
    FileSystem.FileSystem
  > {
    return this.ui.openPath(this.staged.proposedPath);
  }

  readProposedContent(): Effect.Effect<
    string,
    HostCommandFailure,
    FileSystem.FileSystem
  > {
    return FileSystem.FileSystem.use((fs) =>
      fs.readFileString(this.staged.proposedPath),
    ).pipe(
      Effect.mapError((cause) => hostFailure('approval.readProposed', cause)),
    );
  }

  /**
   * Close the view before the files behind it go, in that order. The close
   * names this request's preview, so a request answered while the user reads
   * another diff takes only its own off the Review workbench. `unapplied` is
   * the proposed copy as the user's editor saved it: that file stays where
   * the editor has it open, and only the original beside it goes.
   */
  dispose(
    unapplied?: string,
  ): Effect.Effect<void, HostCommandFailure, FileSystem.FileSystem> {
    const { originalPath, proposedPath, cleanup } = this.staged;
    const warned =
      unapplied === undefined
        ? Effect.void
        : this.warn(
            UNAPPLIED_TOOL_EDIT.inFile(this.request.relativePath, proposedPath),
          );
    return warned.pipe(
      Effect.andThen(this.ui.closeDiff(this.request.requestId)),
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
    );
  }
}
