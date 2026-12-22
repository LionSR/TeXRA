// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - common
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - shared schemas
import type { AppSignals } from '@platform/appSignals';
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
interface WritableFileTarget {
  file: ToolPathResolution;
  /** The file's content; null when there is no file yet. */
  original: string | null;
}

/** Resolve and load a file for editing. */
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

interface FileEditPresentation {
  summary: string;
  output: string;
}

interface ApprovedFileEditRequest {
  target: WritableFileTarget;
  proposedContent: string;
  sourceTool: string;
  /** Words the result from the text that was written. */
  present: (appliedContent: string) => FileEditPresentation;
}

/**
 * Request approval for an edit, write the approved content (the user's
 * adjustments if any, else the proposal), and shape the canonical tool
 * result. Callers declare only the presentation; approval, writing,
 * rejection, diff notes, and edit metadata remain one invariant pipeline.
 */
export const applyApprovedFileEdit = Effect.fn('applyApprovedFileEdit')(
  function* ({
    target: { file, original },
    proposedContent,
    sourceTool,
    present,
  }: ApprovedFileEditRequest): Effect.fn.Return<
    ToolResult,
    Error,
    ToolContext | FileSystem.FileSystem | AppSignals
  > {
    const displayPath = file.display;
    const approval = yield* requestToolEditApproval({
      path: file.absolute,
      originalContent: original,
      proposedContent,
      sourceTool,
    });
    if (approval.action !== 'apply') {
      return declineResult('Tool edit', approval, {
        rejected: `User rejected ${sourceTool} for ${displayPath}.`,
        target: `${sourceTool} for ${displayPath}.`,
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
  },
);
