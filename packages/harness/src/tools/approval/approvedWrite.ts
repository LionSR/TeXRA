/**
 * Writing an approved edit: the reconciliation of the approved content with
 * the file as it is now, after a wait for approval that can take minutes
 * while other runs write the same workspace.
 */
import * as nodePath from 'node:path';

import { Effect, FileSystem, type PlatformError } from 'effect';

import { WorkspaceFs } from '@platform/rootedFs';
import { ToolError } from '@shared/schemas';
import { mergeEditOnto } from '@tools/unifiedDiff';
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
 * The path is written through its own view of the filesystem: a
 * workspace-relative path through the session's confined `WorkspaceFs` view,
 * an already-absolute one (an external root, a worktree) through the process
 * `FileSystem`. The read, the merge and the write hold the file's lane
 * (`withFileWriteLane`, shared with every other writer of it), and a merge
 * that fails is an
 * {@link ApprovedEditConflictError} rather than a write of the approved
 * content over the concurrent change. The write is `writeEditorText`, the
 * one a person's save makes: the file keeps its CRLF line endings, and a
 * write that fails partway leaves it as it was.
 */
export const writeApprovedContent = Effect.fn('writeApprovedContent')(
  function* (
    path: string,
    /** The file as the edit was proposed against; `null` when it did not
     *  exist, which is not the same as an empty file. */
    original: string | null,
    finalContent: string,
  ): Effect.fn.Return<
    string,
    ApprovedEditConflictError | PlatformError.PlatformError,
    FileSystem.FileSystem | WorkspaceFs
  > {
    const workspace = nodePath.isAbsolute(path)
      ? undefined
      : yield* WorkspaceFs;
    const fs = workspace ?? (yield* FileSystem.FileSystem);
    const file = workspace ? yield* workspace.resolve(path) : path;
    return yield* Effect.gen(function* () {
      const exists = yield* entryExists(fs, path);
      // The proposal read the file as an editor does too, so a file nobody
      // touched meanwhile compares equal, BOM and line ends alike.
      const base = exists ? yield* readEditorText(fs, path) : null;
      const baseContent = base?.text ?? '';
      if (exists && baseContent === finalContent) return baseContent;
      // The file must be there exactly when it was there at proposal: one
      // deleted meanwhile is not recreated, one created meanwhile is not
      // merged into.
      if (exists !== (original !== null)) {
        return yield* new ApprovedEditConflictError(path);
      }
      if (original === finalContent) return baseContent;
      let appliedContent = finalContent;
      if (original !== null && baseContent !== original) {
        const merged = mergeEditOnto(original, finalContent, baseContent);
        if (merged === undefined) {
          return yield* new ApprovedEditConflictError(path);
        }
        appliedContent = merged;
      }
      // A new file lands in its directories as an editor's save does: the
      // parents are created inside the same view the file is written through.
      if (!exists)
        yield* fs.makeDirectory(nodePath.dirname(path), { recursive: true });
      yield* writeEditorText(fs, path, appliedContent, base);
      return appliedContent;
    }).pipe(withFileWriteLane(file));
  },
);

/** {@link writeApprovedContent} for a caller that reports each file's
 *  outcome: a conflict is the value, every other failure stays one. */
export function approvedWriteConflict(
  path: string,
  original: string | null,
  finalContent: string,
) {
  return writeApprovedContent(path, original, finalContent).pipe(
    Effect.as(undefined),
    Effect.catchIf(
      (error): error is ApprovedEditConflictError =>
        error instanceof ApprovedEditConflictError,
      Effect.succeed,
    ),
  );
}
