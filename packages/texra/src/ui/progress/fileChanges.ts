import type {
  ToolFileSection,
  TranscriptRow,
} from '@texra-ai/worldline/transcript';
import { normalizeFilePath } from '@texra-ai/worldline/schemas';

/** One change a call made to one file. */
interface FileChange {
  readonly path: string;
  readonly deleted?: boolean;
  /** What changed in it, when the call recorded that. */
  readonly hunks?: NonNullable<ToolFileSection['hunks']>;
}

/** Whether the row is a call that ran and succeeded: one that failed, was
 *  refused or was skipped read and changed nothing. */
export const isCompletedCall = (
  row: TranscriptRow,
): row is Extract<TranscriptRow, { kind: 'tool' }> =>
  row.kind === 'tool' && row.model.status === 'completed' && !row.log.skipped;

/** The changes a row's call made to files, in its order. */
export const fileChanges = (row: TranscriptRow): FileChange[] =>
  isCompletedCall(row)
    ? (row.log.edits ?? []).map(({ path, deleted, hunks }) => ({
        path: normalizeFilePath(path),
        deleted,
        hunks: hunks?.length ? hunks : undefined,
      }))
    : [];
