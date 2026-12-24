// Node imports
import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';

import { truncatedHexId } from '@utils/core/idHash';
import { meansAbsent, meansUnreadable } from '@utils/files/fsEntryExists';
import { IS_WINDOWS } from '@utils/system/platformPaths';

const STORAGE_LAYOUT = {
  global: 'global-storage',
  workspace: 'workspace-storage',
} as const;

function sanitizeWorkspaceBasename(workspaceRoot: string): string {
  const slug = basename(workspaceRoot)
    .replaceAll(/[^A-Za-z0-9._-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
  return slug || 'workspace';
}

/**
 * The identity a workspace's storage is keyed by, built for storage alone:
 * the host's displayed root keeps its spelling.
 * On macOS and Linux it is the native realpath, which answers the name the
 * filesystem holds; the JS realpath keeps the typed case, so on a
 * case-insensitive volume one folder would key two stores. On Windows the
 * JS realpath stays (the native one rewrites a mapped drive to UNC, see
 * `canonicalizePath`) and the key is case-applied. A root that does not
 * resolve (missing, unreadable) keys by its canonical spelling.
 */
function storageIdentity(workspaceRoot: string): string {
  if (IS_WINDOWS) return workspaceRoot.toLowerCase();
  try {
    return realpathSync.native(workspaceRoot);
  } catch (error) {
    if (!meansAbsent(error) && !meansUnreadable(error)) throw error;
    return workspaceRoot;
  }
}

/**
 * The storage directory name of a workspace. `workspaceRoot` is the host's
 * canonical workspace root (`canonicalizeWorkspaceRoot`, decided once where
 * the host reads it); its storage identity keys one folder to one
 * directory whichever case or host spelled it. A folder on another machine
 * is keyed by that machine too, and as it is spelled: what this one has at
 * the same path says nothing of it.
 */
function workspaceStorageId(
  workspaceRoot: string | undefined,
  machine: string | undefined,
): string {
  const folder = workspaceRoot?.trim();
  let source = 'no-workspace';
  if (folder) source = machine === undefined ? storageIdentity(folder) : folder;
  const key = machine === undefined ? source : `${machine}:${source}`;
  return `${sanitizeWorkspaceBasename(source)}-${truncatedHexId(key, 8)}`;
}

/*
 * Pure path calculators: nothing here creates a directory. The stores that
 * live under these paths (the session database, `JsonStore`) create their own
 * directory when they first write.
 */
/** The process-wide storage directory under a storage root. */
export function resolveGlobalStoragePath(storageRoot: string): string {
  return join(storageRoot, 'v1', STORAGE_LAYOUT.global);
}

/** The directory of every workspace's storage under a storage root. */
export function resolveWorkspaceStoresPath(storageRoot: string): string {
  return join(storageRoot, 'v1', STORAGE_LAYOUT.workspace);
}

/** One workspace's storage directory under a storage root, keyed by the
 *  workspace's identity (`no-workspace` for none) and, for one on another
 *  machine, by that `machine`'s id. */
export function resolveWorkspaceStoragePath(
  storageRoot: string,
  workspaceRoot: string | undefined,
  machine?: string,
): string {
  return join(
    resolveWorkspaceStoresPath(storageRoot),
    workspaceStorageId(workspaceRoot, machine),
  );
}
