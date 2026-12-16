// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - edit previews
import { readNormalizedFile } from '@texra-ai/worldline/node';
import {
  buildDiffHunks,
  countLineChanges,
  reportDiffTimeout,
} from '@texra-ai/worldline/plugins';
import type { HostFailed } from '@texra/hosts/uiHosts';
import type { ToolEditApprovalHost } from '@texra/controllers/approval/ToolEditApprovalController';
import type { BuildDisplayFn } from '@texra/controllers/approval/latexPreview';
import { hostFailure } from '@texra/controllers/session/hostCallFailure';
import {
  toolEditDiffLabel,
  UNAPPLIED_TOOL_EDIT,
} from '@ui/copy/toolEditPreview';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';
import { DESKTOP_DIFF_COMMANDS } from '../shared/desktopDiffMessages.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';

/** The Review pane belongs to one project and each edit to one request.
 *  An external editor gets a copy on disk. A read-only view needs none. */
export const desktopToolEditApprovalHost = ({
  session,
  post,
  openPath,
  openBuildDisplay,
}: {
  session: string;
  post: (message: DesktopPush) => void;
  openPath: (
    path: string,
  ) => Effect.Effect<void, HostFailed, FileSystem.FileSystem>;
  openBuildDisplay: BuildDisplayFn;
}): ToolEditApprovalHost => ({
  openBuildDisplay,
  showDiff: ({ request, staged }) =>
    Effect.gen(function* () {
      const files = yield* staged;
      const { originalContent, proposedContent, requestId } = request;
      const proposedText = files
        ? yield* FileSystem.FileSystem.use((fs) =>
            readNormalizedFile(fs, files.proposedPath),
          ).pipe(
            Effect.mapError((cause) => hostFailure('approval.openDiff', cause)),
          )
        : proposedContent;
      let { lineChanges } = request;
      // Only a hand edit can differ from the change the request already counted.
      if (proposedText !== proposedContent) {
        const diff = buildDiffHunks(originalContent, proposedText);
        yield* reportDiffTimeout(diff.timeout);
        lineChanges = countLineChanges(diff.hunks);
      }
      post({
        command: DESKTOP_DIFF_COMMANDS.SHOW_DIFF,
        session,
        previewId: requestId,
        ...toolEditDiffLabel({ ...request, lineChanges }),
        originalText: originalContent,
        proposedText,
        additions: lineChanges.added,
        deletions: lineChanges.removed,
        language: monacoLanguageForPath(request.path),
      });
    }),
  openProposed: openPath,
  readProposedContent: (proposedPath) =>
    FileSystem.FileSystem.use((fs) => fs.readFileString(proposedPath)).pipe(
      Effect.mapError((cause) => hostFailure('approval.readProposed', cause)),
    ),
  close: (request, staged, unapplied, warn) =>
    Effect.gen(function* () {
      post({
        command: DESKTOP_DIFF_COMMANDS.CLOSE_DIFF,
        session,
        previewId: request.requestId,
      });
      if (!staged) return;
      if (unapplied === undefined) return yield* staged.cleanup;
      // Leave the proposed file where the user's editor has it.
      yield* warn(
        UNAPPLIED_TOOL_EDIT.inFile(request.relativePath, staged.proposedPath),
      );
      yield* FileSystem.FileSystem.use((fs) =>
        fs.remove(staged.originalPath, { force: true }),
      ).pipe(
        Effect.mapError((cause) =>
          hostFailure('approval.removeOriginal', cause),
        ),
      );
    }),
});
