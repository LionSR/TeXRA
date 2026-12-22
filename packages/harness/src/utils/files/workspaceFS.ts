// Local imports
import { relativeToRoot } from '@utils/system/nodeWorkspace';
import { normalizeFilePath } from '@utils/core/pathBasics';

/**
 * The workspace-relative form of `filePath`, symlink-aware. A path outside
 * the workspace comes back as the caller's own path, normalized; with no
 * workspace open the path comes back as it is.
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
