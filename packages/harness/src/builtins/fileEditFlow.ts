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
  appendApprovalDiffNote,
  requestToolEditApproval,
} from '@builtins/approval/toolEditApproval';
import { declineResult } from '@tools/core/declineCopy';
import { writeApprovedContent } from '@builtins/approval/approvedWrite';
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

/** An edit a tool proposes to a file it read with
 *  {@link resolveWritableTarget}. */
export interface FileEdit {
  readonly target: WritableFileTarget;
  /** The whole file as the tool would leave it. */
  readonly proposedContent: string;
  /** Words the result, from the text that was written. */
  readonly present: (appliedContent: string) => {
    readonly summary: string;
    readonly output: string;
  };
}

/**
 * Make an edit and answer the call with it. The person is asked first when
 * the run's policy says so, and may change the text. What is written keeps
 * the file's line ends and any change made to other parts of it while the
 * person decided. The result tells the model what they changed, and records
 * the edit on the run, which a later edit of the file relies on.
 *
 * An edit they decline is an error result that says so. One that no longer
 * applies fails with a `ToolError`, and nothing is written.
 *
 * The question is this function's, so the tool declares
 * `requiresApproval: 'inBody'`: without it, a hook that wants the call asked
 * about has the person asked twice.
 */
export const proposeFileEdit = Effect.fn('proposeFileEdit')(function* ({
  target: { file, original },
  proposedContent,
  present,
}: FileEdit): Effect.fn.Return<
  ToolResult,
  Error,
  ToolContext | FileSystem.FileSystem
> {
  const { toolName } = yield* ToolContext;
  const displayPath = file.display;
  const approval = yield* requestToolEditApproval({
    path: file.absolute,
    originalContent: original,
    proposedContent,
  });
  if (approval.action !== 'apply') {
    return declineResult('Tool edit', approval, {
      rejected: `User rejected ${toolName} for ${displayPath}.`,
      target: `${toolName} for ${displayPath}.`,
    });
  }

  const appliedContent = yield* writeApprovedContent(
    file,
    approval.originalContent,
    approval.appliedContent,
  );
  const presentation = present(appliedContent);
  const output = yield* appendApprovalDiffNote(
    presentation.output,
    displayPath,
    approval.proposedContent,
    appliedContent,
  );

  return {
    status: 'executed',
    summary: presentation.summary,
    output,
    edits: [
      {
        path: displayPath,
        lineChanges: approval.lineChanges,
        startLine: approval.startLine,
        hunks: approval.hunks,
      },
    ],
  };
});
