import { Effect } from 'effect';

import { operationPermission, requestApproval } from '@agent/runtime/requests';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { pathToLocationIn } from '@common/storage/fileLocation';
import { scratchOwnerUnder } from '@common/storage/storageLayout';
import { ToolContext } from '@tools/core/ToolTypes';
import type {
  LineChanges,
  DeclineDecision,
  ToolEditContent,
  ToolEditRequest,
} from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { inRunTree, runViewOf } from '@shared/session/sessionView';
import {
  buildDiffHunks,
  countLineChanges,
  firstChangedLine,
  reportDiffTimeout,
  unifiedDiffText,
  type Hunk,
} from '@builtins/unifiedDiff';
import { workspaceRelativePath } from '@utils/files/workspaceFS';
import { fencedBlock } from '@utils/text/stringUtils';

/**
 * What a tool proposes; {@link requestToolEditApproval} derives the rest:
 * the diff a host shows (hunks, the first changed line), computed once, and
 * the permission every surface lists.
 */
export interface ToolEditProposal {
  /** The file's absolute path. */
  readonly path: string;
  /** Null when the file did not exist when this edit was proposed. */
  readonly originalContent: string | null;
  readonly proposedContent: string;
  readonly sourceTool: string;
}

/**
 * `appliedContent` is required on acceptance: the proposed file as the user
 * left it (the decision's `content`), else the proposal itself, so this is a
 * type-level guarantee rather than a convention callers must null-check.
 */
export type ToolEditApprovalResult =
  | {
      readonly action: 'apply';
      readonly appliedContent: string;
      /** The reviewed base, used to reconcile changes made while waiting. */
      readonly originalContent: string | null;
      /** The reviewed proposal, before any edits made in the approval view. */
      readonly proposedContent: string;
      readonly lineChanges: LineChanges;
      readonly startLine: number;
      /** The diff from the original to what was applied. */
      readonly hunks: readonly Hunk[];
    }
  | DeclineDecision;

/** What a person reviews of an edit: its content as `request.preview`
 *  shows it, the original `null` when the file did not exist, which
 *  applying it reads to detect a file created meanwhile. */
type ReviewedEdit = Omit<ToolEditContent, 'originalContent'> & {
  readonly originalContent: string | null;
};

const reviewEdit = Effect.fnUntraced(function* (
  originalContent: string | null,
  proposedContent: string,
): Effect.fn.Return<ReviewedEdit> {
  const original = originalContent ?? '';
  const { hunks, timeout } =
    original === proposedContent
      ? { hunks: [], timeout: undefined }
      : buildDiffHunks(original, proposedContent);
  yield* reportDiffTimeout(timeout);
  return {
    originalContent,
    proposedContent,
    hunks,
    firstChangedLine: firstChangedLine(hunks, proposedContent),
  };
});

/**
 * Whether an edit of `path` lands in the scratch directory of the calling
 * run or of a run above it, which nobody is asked about: it changes no file
 * of the person's. A path that cannot be resolved is asked about.
 */
const writesScratch = Effect.fnUntraced(function* (
  { runId, env: { roots } }: RunToolCall,
  path: string,
) {
  const owner = yield* Effect.try(() =>
    scratchOwnerUnder(
      roots.storage,
      pathToLocationIn(roots.workspace, path).absolutePath,
    ),
  ).pipe(Effect.orElseSucceed(() => undefined));
  if (owner === undefined) return false;
  const { listing } = (yield* SessionViewAccess).reader.current();
  return inRunTree(listing, runViewOf(listing, runId), owner);
});

// ============================================================================
// Approval queue and request handling
// ============================================================================

/**
 * Ask the person for an edit when the session's policy, given what the
 * call's hooks said, asks: a `toolEdit` request of the run whose preview
 * is the proposal's content (the original and proposed text with their
 * diff), which every surface reads through `request.preview`; answered by
 * a surface's `request.decide`, or by the edit grant turned on meanwhile.
 * An approve applies the file as the person left it: the approval's tool
 * edit, else the proposal.
 */
export const requestToolEditApproval = (
  request: ToolEditProposal,
): Effect.Effect<ToolEditApprovalResult, never, ToolContext> =>
  inRunSession(
    Effect.fn('requestToolEditApproval')(function* (call: RunToolCall) {
      const { runId, hook } = call;
      const { originalContent, path, sourceTool } = request;
      const answer =
        hook !== 'ask' && (yield* writesScratch(call, path))
          ? 'allow'
          : yield* operationPermission(runId, 'toolEdit', hook);
      if (answer !== 'present' && answer !== 'allow') return answer;

      // The file is written from LF text, which restores the line ending
      // the file has, so a proposal a model wrote with CRLF is read as LF
      // here, whoever approves it.
      const proposedContent = toLf(request.proposedContent);
      const reviewed = yield* reviewEdit(originalContent, proposedContent);
      let appliedContent = proposedContent;
      if (answer === 'present') {
        const permission: ToolEditRequest = {
          path,
          relativePath: workspaceRelativePath(call.env.roots.workspace, path),
          sourceTool,
          lineChanges: countLineChanges(reviewed.hunks),
        };
        const decision = yield* requestApproval(call, {
          kind: 'toolEdit',
          data: permission,
          preview: {
            ...reviewed,
            originalContent: reviewed.originalContent ?? '',
          },
        });
        if (decision.action !== 'approve') return decision;
        appliedContent = toLf(decision.edit?.content ?? proposedContent);
      }

      // The person may have changed the proposal in the approval view.
      const applied =
        appliedContent === reviewed.proposedContent
          ? reviewed
          : yield* reviewEdit(reviewed.originalContent, appliedContent);
      return {
        action: 'apply' as const,
        originalContent: reviewed.originalContent,
        proposedContent: reviewed.proposedContent,
        appliedContent,
        lineChanges: countLineChanges(applied.hunks),
        startLine: (applied.firstChangedLine ?? 0) + 1,
        hunks: applied.hunks,
      };
    }),
  );

const toLf = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * Append the unified user-adjustment diff note to a base output message, or
 * return the base message unchanged when the user made no adjustments.
 */
export function appendApprovalDiffNote(
  baseOutput: string,
  path: string,
  proposedContent: string,
  appliedContent: string,
): Effect.Effect<string> {
  const diff = unifiedDiffText(proposedContent, appliedContent);
  return reportDiffTimeout(diff.timeout).pipe(
    Effect.as(
      diff.text
        ? `${baseOutput}\n\nUser adjustments to ${path}:\n\n${fencedBlock(diff.text, 'diff')}`
        : baseOutput,
    ),
  );
}
