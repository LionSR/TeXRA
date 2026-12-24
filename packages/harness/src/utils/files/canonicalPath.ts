import * as fs from 'node:fs';
import * as path from 'node:path';

// Third-party imports
import { Effect, type FileSystem, type PlatformError, Predicate } from 'effect';

import { entryTypeIn, meansAbsent } from '@utils/files/fsEntryExists';

/** The most dangling links followed on the way to a path, the kernel's own
 *  bound (`ELOOP`). */
const MAX_LINK_HOPS = 32;

/**
 * Canonicalise a path of this machine, for a workspace's identity, which is
 * known before any service is ({@link canonicalPathIn} is for the files in
 * one): resolve `.`/`..` segments, then walk symlinks via
 * realpath. When the final segment does not exist yet (ENOENT / ENOTDIR) we
 * recursively canonicalise the longest existing prefix and re-append the
 * non-existent tail, so writes that create new files still match. A dangling
 * symlink on the way is followed to where it points, since that is where a
 * write through it lands.
 *
 * Throws on permission errors (EACCES/EPERM) or any unexpected error.
 * `canonicalizeWorkspaceRoot` is the one tolerant caller.
 *
 * Uses the JS `realpathSync`, not `.native`: on Windows the native call
 * rewrites a mapped drive to its UNC target, and the workspace identity built
 * on this function must keep the spelling the user opened.
 */
export function canonicalizePath(p: string): string {
  return canonicalizeFollowingLinks(p, 0);
}

function canonicalizeFollowingLinks(p: string, linkHops: number): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync(resolved);
  } catch (err) {
    if (!meansAbsent(err)) throw err;
    // realpath fails the same way on a dangling link and on a missing entry;
    // readlink tells them apart.
    const target =
      linkHops < MAX_LINK_HOPS ? readLinkOrUndefined(resolved) : undefined;
    if (target !== undefined) {
      return canonicalizeFollowingLinks(
        path.resolve(path.dirname(resolved), target),
        linkHops + 1,
      );
    }
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved; // reached the filesystem root
    return path.join(
      canonicalizeFollowingLinks(parent, linkHops),
      path.basename(resolved),
    );
  }
}

/** The target of `entry` when it is a symlink; `undefined` for anything else. */
function readLinkOrUndefined(entry: string): string | undefined {
  try {
    return fs.readlinkSync(entry);
  } catch (err) {
    // EINVAL (not a link), or ENOENT or ENOTDIR (nothing there): not a
    // dangling link. Anything else (EACCES, ELOOP, ...) propagates, so a
    // path that cannot be verified fails closed.
    const notALink =
      Predicate.hasProperty(err, 'code') && err.code === 'EINVAL';
    if (notALink || meansAbsent(err)) return undefined;
    throw err;
  }
}

/** What {@link canonicalizePath} answers, read through `fs`: a project's
 *  files need not be on this machine. */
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
        const dangling =
          linkHops < MAX_LINK_HOPS &&
          (yield* entryTypeIn(fs, resolved)) === 'SymbolicLink';
        const parent = path.dirname(resolved);
        if (dangling)
          return yield* canonicalPathIn(
            fs,
            path.resolve(parent, yield* fs.readLink(resolved)),
            linkHops + 1,
          );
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
