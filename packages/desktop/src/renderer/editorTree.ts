// Third-party imports
import { getBasename, normalizeFilePath } from '@texra-ai/worldline/schemas';

// Local imports - shared types
import type { HostOutcome } from '@texra/shared/session/sessionFrames';

/** One child of a workspace directory, as the host lists it. */
export type EditorFileEntry = Extract<
  HostOutcome,
  { kind: 'entries' }
>['entries'][number];

/** One row of a tree; a folder of the Files tree lists its own rows when it
 *  is opened. */
export interface EditorTreeEntry {
  readonly kind: 'directory' | 'file';
  readonly name: string;
  readonly path: string;
}

export type EditorTreeNode =
  | (EditorTreeEntry & { readonly kind: 'file' })
  | (EditorTreeEntry & {
      readonly kind: 'directory';
      readonly children: readonly EditorTreeNode[];
    });

/**
 * Split a workspace-relative path into its directory/file segments, normalizing
 * separators and dropping empty and `.` segments, so `./a/b`, `a//b`, `a/b/`,
 * and `a\b` all parse to `['a', 'b']`.
 */
function workspacePathSegments(path: string): string[] {
  return normalizeFilePath(path)
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');
}

/** File-manager order: `file2` before `file10`, case and accents ignored. */
const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function compareTreeNodes(
  left: EditorTreeEntry,
  right: EditorTreeEntry,
): number {
  if (left.kind !== right.kind) {
    return left.kind === 'directory' ? -1 : 1;
  }
  return byName.compare(left.name, right.name);
}

/**
 * Converts a flat list of file paths into a nested tree, each path's leading
 * segments becoming its directories.
 *
 * Review surfaces receive an already-complete changed-file list, so they keep
 * this full-tree representation. The workspace explorer uses
 * {@link buildEditorDirectoryEntries} instead and never calls this recursively.
 */
export function buildEditorTree(
  paths: readonly string[],
): readonly EditorTreeNode[] {
  const root: EditorTreeNode[] = [];
  // Each directory's children by its path, so a later file finds the
  // directory an earlier one made.
  const childrenOf = new Map<string, EditorTreeNode[]>();

  for (const filePath of paths) {
    const segments = workspacePathSegments(filePath);
    let siblings = root;
    for (const [index, name] of segments.entries()) {
      if (index === segments.length - 1) {
        siblings.push({ kind: 'file', name, path: filePath });
        break;
      }
      const path = segments.slice(0, index + 1).join('/');
      let children = childrenOf.get(path);
      if (children === undefined) {
        children = [];
        childrenOf.set(path, children);
        siblings.push({ kind: 'directory', name, path, children });
      }
      siblings = children;
    }
  }

  for (const nodes of [root, ...childrenOf.values()]) {
    nodes.sort(compareTreeNodes);
  }
  return root;
}

/**
 * Converts one direct directory listing into sorted tree rows.
 *
 * The main process returns direct children only. Keeping this boundary flat is
 * what lets the renderer request each directory lazily instead of crawling the
 * entire workspace before showing the first row.
 */
export function buildEditorDirectoryEntries(
  entries: readonly EditorFileEntry[],
): readonly EditorTreeEntry[] {
  return entries
    .map(({ path, isDirectory }): EditorTreeEntry => ({
      kind: isDirectory ? 'directory' : 'file',
      name: getBasename(path),
      path,
    }))
    .sort(compareTreeNodes);
}
