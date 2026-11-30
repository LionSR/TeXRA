// Local imports
import { relativeToRoot } from '@utils/system/nodeWorkspace';
import { normalizeFilePath } from '@utils/core/pathBasics';

/**
 * The workspace-relative form of `filePath`, symlink-aware. A path outside
 * the workspace (or with no workspace open) comes back as the caller's own
 * path, normalized.
 */
export function workspaceRelativePath(
  root: string | undefined,
  filePath: string,
): string {
  if (!root) {
    return filePath;
  }
  return normalizeFilePath(relativeToRoot(root, filePath) ?? filePath);
}
