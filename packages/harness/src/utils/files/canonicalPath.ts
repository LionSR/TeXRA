import * as nodeFs from 'node:fs';
import * as path from 'node:path';

// Third-party imports
import { Effect, type FileSystem, type PlatformError } from 'effect';

import { entryTypeIn, meansAbsent } from '@utils/files/fsEntryExists';

/** The most dangling links followed on the way to a path, the kernel's own
 *  bound (`ELOOP`). */
const MAX_LINK_HOPS = 32;

/**
 * The real path of `target`, which need not exist: symlinks are followed, and
 * where nothing is there yet, the longest existing prefix is resolved and the
 * rest joined to it, so a write that creates a file is named as it will be. A
 * dangling symlink on the way is followed to where it points, since that is
 * where a write through it lands. Only absence is recovered: a path that
 * cannot be read fails.
 */
export const canonicalPathIn = (
  fs: FileSystem.FileSystem,
  target: string,
  linkHops = 0,
): Effect.Effect<string, PlatformError.PlatformError> => {
  const resolved = path.resolve(target);
  return fs.realPath(resolved).pipe(
    Effect.catchIf(
      meansAbsent,
      Effect.fnUntraced(function* () {
        const parent = path.dirname(resolved);
        // realPath fails the same way on a dangling link and a missing entry.
        if (
          linkHops < MAX_LINK_HOPS &&
          (yield* entryTypeIn(fs, resolved)) === 'SymbolicLink'
        ) {
          const link = yield* fs.readLink(resolved);
          return yield* canonicalPathIn(
            fs,
            path.resolve(parent, link),
            linkHops + 1,
          );
        }
        // Nothing there up to the file system's root.
        if (parent === resolved) return resolved;
        return path.join(
          yield* canonicalPathIn(fs, parent, linkHops),
          path.basename(resolved),
        );
      }),
    ),
  );
};

/**
 * What {@link canonicalPathIn} answers for a path of this machine, in the
 * calling turn: for a workspace's identity, which is known before any service
 * is. It throws what the other fails with.
 *
 * Uses the JS `realpathSync`, not `.native`: on Windows the native call
 * rewrites a mapped drive to its UNC target, and the workspace identity built
 * on this function must keep the spelling the user opened.
 */
export function canonicalizePath(target: string, linkHops = 0): string {
  const resolved = path.resolve(target);
  try {
    return nodeFs.realpathSync(resolved);
  } catch (error) {
    if (!meansAbsent(error)) throw error;
  }
  const parent = path.dirname(resolved);
  const entry = nodeFs.lstatSync(resolved, { throwIfNoEntry: false });
  if (linkHops < MAX_LINK_HOPS && entry?.isSymbolicLink()) {
    const link = nodeFs.readlinkSync(resolved);
    return canonicalizePath(path.resolve(parent, link), linkHops + 1);
  }
  if (parent === resolved) return resolved;
  return path.join(canonicalizePath(parent, linkHops), path.basename(resolved));
}
