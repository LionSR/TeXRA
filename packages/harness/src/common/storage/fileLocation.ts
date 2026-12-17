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
 * open (`workspaceRoot` undefined) an absolute path is external and a relative
 * one throws: nothing stands in for the missing root.
 */
export function pathToLocationIn(
  workspaceRoot: string | undefined,
  target: string,
): Exclude<FileLocation, { kind: 'runStorage' }> {
  if (!workspaceRoot) {
    if (!path.isAbsolute(target)) {
      throw new Error('Workspace path is not available.');
    }
    return { kind: 'external', absolutePath: target };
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
