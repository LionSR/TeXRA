// Node imports
import * as path from 'node:path';

// Local imports
import type { FileLocation } from '@shared/schemas';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { escapesRoot } from '@utils/core/pathCore';
import { workspaceRelativePath } from '@utils/files/workspaceFS';

/**
 * A path's `FileLocation` against the workspace root its caller holds:
 * `workspace` when it lies inside `workspaceRoot` (an absolute path by its
 * symlink-aware relative form, a relative one read against the root with
 * either separator), `external` otherwise, never `runStorage`. With no folder
 * open (`workspaceRoot` undefined) every path is external, a relative one
 * resolved against the process's working directory, and an empty one throws.
 */
export function pathToLocationIn(
  workspaceRoot: string | undefined,
  target: string,
): Exclude<FileLocation, { kind: 'runStorage' }> {
  if (!workspaceRoot) {
    if (!target) {
      throw new Error('Cannot resolve empty path without workspace');
    }
    return { kind: 'external', absolutePath: path.resolve(target) };
  }

  if (path.isAbsolute(target)) {
    const relativePath = workspaceRelativePath(workspaceRoot, target);
    if (!path.isAbsolute(relativePath) && !escapesRoot(relativePath)) {
      return { kind: 'workspace', absolutePath: target, relativePath };
    }
    return { kind: 'external', absolutePath: target };
  }

  // Empty and relative paths are pure path logic. Backslashes become '/'
  // before `posix.normalize` so '..' segments collapse on every platform: on
  // POSIX a backslash is a valid filename character and `path.normalize`
  // would keep it.
  const relativePath = path.posix.normalize(normalizeFilePath(target));
  // `startsWith('..')` alone also matches a first segment that merely begins
  // with two dots (`..notes.md`), which is a file inside the root.
  if (relativePath === '..' || relativePath.startsWith('../')) {
    return {
      kind: 'external',
      absolutePath: path.resolve(workspaceRoot, target),
    };
  }
  return {
    kind: 'workspace',
    absolutePath: path.join(workspaceRoot, relativePath),
    relativePath,
  };
}
