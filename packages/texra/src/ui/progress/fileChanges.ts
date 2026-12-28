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
export function fileChanges(row: TranscriptRow): FileChange[] {
  if (!isCompletedCall(row)) return [];
  const { model, log } = row;
  // A tool can report edits to more than the file named in its input.
  const recorded =
    log.result?.status === 'executed' ? (log.result.edits ?? []) : [];
  const changes: FileChange[] = recorded.map(({ path, hunks }) => ({
    path: normalizeFilePath(path),
    hunks: hunks?.length ? hunks : undefined,
  }));
  const writes = model.kind === 'write' || model.isEdit;
  for (const section of model.sections) {
    // A patch card records each change on its file, not in result.edits.
    if (section.kind === 'fileList') {
      for (const { path, note } of section.files)
        if (note === 'add' || note === 'update' || note === 'delete')
          changes.push({
            path: normalizeFilePath(path),
            deleted: note === 'delete',
          });
    } else if (
      section.kind === 'file' &&
      section.namespace === 'workspace' &&
      writes &&
      recorded.length === 0
    )
      changes.push({ path: normalizeFilePath(section.path) });
  }
  return changes;
}
