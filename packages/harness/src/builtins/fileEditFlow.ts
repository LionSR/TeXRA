// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - common
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - shared schemas
import type { ToolResult } from '@shared/schemas';
import {
  resolveToolPath,
  type ToolPathResolution,
} from '@tools/pathResolution';

// Local imports - tools
import {
  buildDiffHunks,
  countLineChanges,
  firstChangedLine,
  reportDiffTimeout,
} from '@builtins/unifiedDiff';
import { writeEdit } from '@builtins/writeEdit';
import { entryExists } from '@utils/files/fsEntryExists';
import { readEditorText } from '@utils/files/fsDurability';

/** A file an edit tool may rewrite, with the content it holds now. */
export interface WritableFileTarget {
  readonly file: ToolPathResolution;
  /** The file's text, its line ends as `\n`; null when there is no file yet. */
  readonly original: string | null;
}

/** The file a tool's input names, resolved and read for an edit. */
export const resolveWritableTarget = Effect.fn('resolveWritableTarget')(
  function* (
    inputPath: string,
  ): Effect.fn.Return<
    WritableFileTarget,
    Error,
    ToolContext | FileSystem.FileSystem
  > {
    const call = yield* ToolContext;
    const file = yield* resolveToolPath(call.env, inputPath);
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* entryExists(fs, file.absolute);
    return {
      file,
      original: exists ? (yield* readEditorText(fs, file.absolute)).text : null,
    };
  },
);

/** An edit a tool makes to a file it read with
 *  {@link resolveWritableTarget}. */
export interface FileEdit {
  readonly target: WritableFileTarget;
  /** The whole file as the tool would leave it. */
  readonly content: string;
  /** Words the result, from the text that was written. */
  readonly present: (written: string) => {
    readonly summary: string;
    readonly output: string;
  };
}

/**
 * Make an edit and answer the call with it. What is written keeps the file's
 * line ends and any change made to other parts of it since the tool read it.
 * The result records the edit on the run, which a later edit of the file
 * relies on. An edit that no longer applies fails with a `ToolError`, and
 * nothing is written.
 */
export const applyFileEdit = Effect.fn('applyFileEdit')(function* ({
  target: { file, original },
  content,
  present,
}: FileEdit): Effect.fn.Return<
  ToolResult,
  Error,
  ToolContext | FileSystem.FileSystem
> {
  // The file is written from LF text, which restores the line ending the
  // file has, so text a model wrote with CRLF is read as LF here.
  const text = content.replaceAll('\r\n', '\n');
  const before = original ?? '';
  const { hunks, timeout } =
    before === text
      ? { hunks: [], timeout: undefined }
      : buildDiffHunks(before, text);
  yield* reportDiffTimeout(timeout);
  const { summary, output } = present(yield* writeEdit(file, original, text));
  return {
    status: 'executed',
    summary,
    output,
    edits: [
      {
        path: file.display,
        lineChanges: countLineChanges(hunks),
        startLine: (firstChangedLine(hunks, text) ?? 0) + 1,
        hunks,
      },
    ],
  };
});
