// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - common
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - shared schemas
import type { AppSignals } from '@platform/appSignals';
import { WorkspaceFs } from '@platform/rootedFs';
import { ToolError, type ToolResult } from '@shared/schemas';
import { resolveToolPath } from '@tools/pathResolution';

// Local imports - tools
import {
  appendApprovalDiffNote,
  requestToolEditApproval,
} from '@tools/approval/toolEditApproval';
import { refusalResult } from '@tools/approval/refusalCopy';
import { writeApprovedContent } from '@tools/approval/approvedWrite';
import { entryExists } from '@utils/files/fsEntryExists';
import { readNormalizedFile } from '@utils/files/fsDurability';

/** A file an edit tool may rewrite, with the content it holds now. */
interface WritableFileTarget {
  path: string;
  displayPath: string;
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
    const {
      fsPath: path,
      absolute: absolutePath,
      display: displayPath,
    } = yield* resolveToolPath(call.env, inputPath);

    const fs = yield* FileSystem.FileSystem;
    const exists = yield* entryExists(fs, absolutePath);

    return {
      path,
      displayPath,
      original: exists ? yield* readNormalizedFile(fs, absolutePath) : null,
    };
  },
);

/**
 * Replace the first occurrence of `search`, or every one, with `replacement`
 * inserted verbatim: a function replacer's result is never read for dollar
 * patterns, which prose and code are full of.
 */
export function replaceLiteral(
  content: string,
  search: string,
  replacement: string,
  all: boolean,
): string {
  const verbatim = (): string => replacement;
  return all
    ? content.replaceAll(search, verbatim)
    : content.replace(search, verbatim);
}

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
    target: { path, displayPath, original },
    proposedContent,
    sourceTool,
    present,
  }: ApprovedFileEditRequest): Effect.fn.Return<
    ToolResult,
    Error,
    ToolContext | FileSystem.FileSystem | WorkspaceFs | AppSignals
  > {
    const approval = yield* requestToolEditApproval({
      path,
      originalContent: original,
      proposedContent,
      sourceTool,
    });
    if (approval.action !== 'apply') {
      return refusalResult('Tool edit', approval, {
        rejected: `User rejected ${sourceTool} for ${displayPath}.`,
        target: `${sourceTool} for ${displayPath}.`,
      });
    }

    const appliedContent = yield* writeApprovedContent(
      path,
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
        },
      ],
    };
  },
);
