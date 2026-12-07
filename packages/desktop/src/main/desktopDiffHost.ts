import { Effect, FileSystem } from 'effect';

import {
  buildDiffHunks,
  countLineChanges,
  reportDiffTimeout,
} from '@texra-ai/worldline/plugins';
import { readNormalizedFile } from '@texra-ai/worldline/node';
import type { DiffLabel } from '@texra/hosts/uiHosts';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';

import { DESKTOP_DIFF_COMMANDS } from '../shared/desktopDiffMessages.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';

/**
 * The Review-tab verbs of one open project, filed under `reviewSession`: the
 * project's storage root, the key the renderer keeps a review under. A
 * window shows several open projects at once, so the window binds one of
 * these per project beside the preview host's `openBuildDisplayIn`, from the
 * same `session.roots`; that keeps a run in a hidden project posting to its
 * own Review pane instead of the shown one's.
 */
export function projectDiffHost(
  post: (message: DesktopPush) => void,
  reviewSession: string,
) {
  return {
    /**
     * Show the diff of two absolute paths in the Review workbench under
     * `previewId`, the key `closeDiff` closes it by, so no close can dismiss
     * a diff its sender did not open. Both sides are read through the
     * caller's filesystem.
     */
    openDiff(
      originalPath: string,
      proposedPath: string,
      { title, displayPath }: DiffLabel,
      previewId: string,
    ): Effect.Effect<void, Error, FileSystem.FileSystem> {
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        // Both sides of a diff are absolute paths their caller chose — a
        // run's output, an accepted file, a temp copy — so they are read
        // through the process filesystem rather than through either rooted
        // view.
        const [originalContent, proposedContent] = yield* Effect.all(
          [
            readNormalizedFile(fs, originalPath),
            readNormalizedFile(fs, proposedPath),
          ],
          { concurrency: 2 },
        );
        // Compare opens pairs no approval diffed, so this diff reports its
        // own timeout.
        const diff = buildDiffHunks(originalContent, proposedContent);
        yield* reportDiffTimeout(diff.timeout);
        const { added, removed } = countLineChanges(diff.hunks);
        post({
          command: DESKTOP_DIFF_COMMANDS.SHOW_DIFF,
          session: reviewSession,
          previewId,
          title,
          displayPath,
          originalText: originalContent,
          proposedText: proposedContent,
          additions: added,
          deletions: removed,
          language: monacoLanguageForPath(proposedPath),
        });
      });
    },
    /**
     * Close the diff `previewId` names: the renderer's `desktop:closeDiff`,
     * the counterpart of the `desktop:showDiff` that opened it. The Review
     * pane holds a review per path, so this takes off the ones this diff
     * opened and leaves the rest standing; the workbench tab goes only once
     * the pane is empty.
     */
    closeDiff(previewId: string): Effect.Effect<void> {
      return Effect.sync(() =>
        post({
          command: DESKTOP_DIFF_COMMANDS.CLOSE_DIFF,
          session: reviewSession,
          previewId,
        }),
      );
    },
  };
}
