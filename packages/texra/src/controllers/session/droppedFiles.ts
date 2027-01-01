// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports
import { statIfPresent, workspaceRelativePath } from '@texra-ai/worldline/node';
import {
  filePathOfFileUrl,
  hasExtension,
  Rejected,
} from '@texra-ai/worldline/schemas';

/**
 * One dropped path, named as the file picker names a pick (relative inside
 * the workspace, absolute outside it), or `null` when the launcher does not
 * take it.
 *
 * A path that names no regular file, or nothing any more, is not taken. Any
 * other stat failure (an unreadable folder, a symlink loop), and a `file:`
 * URL that does not decode, fails the whole drop instead of quietly
 * shrinking it.
 */
const droppedFile = Effect.fn('droppedFile')(function* (
  workspaceRoot: string,
  raw: string,
) {
  const trimmed = raw.trim();
  const dropped = trimmed.startsWith('file:')
    ? filePathOfFileUrl(trimmed)
    : trimmed;
  if (dropped === null)
    return yield* new Rejected({
      reason: `Dropped path is not a file URL: ${trimmed}`,
    });
  const absolute = path.resolve(workspaceRoot, dropped);
  const fs = yield* FileSystem.FileSystem;
  const info = yield* statIfPresent(fs, absolute);
  return info?.type === 'File'
    ? workspaceRelativePath(workspaceRoot, absolute)
    : null;
});

/**
 * A launcher drop onto one field: the files that field accepts, deduplicated
 * and in drop order (none without a workspace). A drop that attached nothing
 * but rejected something is a rejection rather than an empty result.
 */
export const attachDroppedFiles = Effect.fn('attachDroppedFiles')(function* (
  workspaceRoot: string | undefined,
  rawPaths: readonly string[],
  allowedExtensions: readonly string[],
) {
  const resolved =
    workspaceRoot === undefined
      ? rawPaths.map(() => null)
      : yield* Effect.forEach(
          rawPaths,
          (raw) => droppedFile(workspaceRoot, raw),
          { concurrency: 8 },
        );
  const takes = fieldTakes(allowedExtensions);
  const attached = new Set<string>();
  let rejectedCount = 0;
  for (const filePath of resolved) {
    if (!filePath || !takes(filePath)) {
      rejectedCount += 1;
      continue;
    }
    attached.add(filePath);
  }
  if (attached.size === 0 && rejectedCount > 0)
    return yield* new Rejected({
      reason:
        'No dropped files were attached. Drop regular files with supported extensions.',
    });
  return { paths: [...attached], rejectedCount };
});

/**
 * Whether a launcher field whose files have `allowedExtensions` (each with
 * its dot) takes a file, by its extension as the file listing reads it: the
 * one test a drop applies.
 */
function fieldTakes(
  allowedExtensions: readonly string[],
): (filePath: string) => boolean {
  return (filePath) =>
    allowedExtensions.some((extension) => hasExtension(filePath, extension));
}
