/**
 * Writing an approved edit: the reconciliation of the approved content with
 * the file as it is now, after a wait for approval that can take minutes
 * while other runs write the same workspace.
 */
import * as nodePath from 'node:path';

import { Effect, FileSystem, type PlatformError } from 'effect';

import { asToolError, ToolError } from '@shared/schemas';
import type { ToolPathResolution } from '@tools/pathResolution';
import { mergeEditOnto } from '@builtins/unifiedDiff';
import { canonicalizePath } from '@utils/files/canonicalPath';
import { withFileWriteLane } from '@utils/files/fileWriteLane';
import { entryExists } from '@utils/files/fsEntryExists';
import { readEditorText, writeEditorText } from '@utils/files/fsDurability';

/**
 * The approved edit no longer applies: the file changed on disk while the
 * edit waited for approval (another run, a subagent, the user's editor), and
 * the approved change overlaps a change made to that version, or the
 * file was deleted or created meanwhile. Nothing was written.
 */
export class ApprovedEditConflictError extends ToolError {
  constructor(path: string) {
    super(
      `${path} changed on disk, was deleted or was created while this edit waited for approval, so the approved change no longer applies. Nothing was written. Re-read the file and redo the edit.`,
      { summary: `Edit conflict: ${path}` },
    );
  }
}

/**
 * Reconcile approved content with the current workspace file. The caller's
 * result records the write (`edits`), which is what a later edit of the
 * file requires in the run's rows.
 *
 * The read, the merge and the write hold the file's lane
 * (`withFileWriteLane`, shared with every other writer of it). A merge that
 * fails, and a link put in the path meanwhile, is an
 * {@link ApprovedEditConflictError}, so the approved content lands neither
 * over a concurrent change nor in another file. The write is `writeEditorText`, the
 * one a person's save makes: the file keeps its CRLF line endings, and a
 * write that fails partway leaves it as it was.
 */
export const writeApprovedContent = Effect.fn('writeApprovedContent')(
  function* (
    /** The file, as `resolveToolPath` resolved it for the proposal. */
    { absolute, real, display }: ToolPathResolution,
    /** The file as the edit was proposed against; `null` when it did not
     *  exist, which is not the same as an empty file. */
    original: string | null,
    finalContent: string,
  ): Effect.fn.Return<
    string,
    ToolError | PlatformError.PlatformError,
    FileSystem.FileSystem
  > {
    const fs = yield* FileSystem.FileSystem;
    return yield* Effect.gen(function* () {
      const now = yield* Effect.try({
        try: () => canonicalizePath(absolute),
        catch: asToolError,
      });
      if (now !== real) return yield* new ApprovedEditConflictError(display);
      const exists = yield* entryExists(fs, absolute);
      // The proposal read the file as an editor does too, so a file nobody
      // touched meanwhile compares equal, BOM and line ends alike.
      const base = exists ? yield* readEditorText(fs, absolute) : null;
      const baseContent = base?.text ?? '';
      if (exists && baseContent === finalContent) return baseContent;
      // The file must be there exactly when it was there at proposal: one
      // deleted meanwhile is not recreated, one created meanwhile is not
      // merged into.
      if (exists !== (original !== null)) {
        return yield* new ApprovedEditConflictError(display);
      }
      if (original === finalContent) return baseContent;
      let appliedContent = finalContent;
      if (original !== null && baseContent !== original) {
        const merged = mergeEditOnto(original, finalContent, baseContent);
        if (merged === undefined) {
          return yield* new ApprovedEditConflictError(display);
        }
        appliedContent = merged;
      }
      // A new file lands in its directories as an editor's save does.
      if (!exists)
        yield* fs.makeDirectory(nodePath.dirname(absolute), {
          recursive: true,
        });
      yield* writeEditorText(fs, absolute, appliedContent, base);
      return appliedContent;
    }).pipe(withFileWriteLane(absolute));
  },
);

/** {@link writeApprovedContent} for a caller that reports each file's
 *  outcome: a conflict is the value, every other failure stays one. */
export function approvedWriteConflict(
  file: ToolPathResolution,
  original: string | null,
  finalContent: string,
) {
  return writeApprovedContent(file, original, finalContent).pipe(
    Effect.as(undefined),
    Effect.catchIf(
      (error): error is ApprovedEditConflictError =>
        error instanceof ApprovedEditConflictError,
      Effect.succeed,
    ),
  );
}
