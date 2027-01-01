// A digest of every file an installed plugin ships: the revision its
// native module, programs, agents and servers are held and recorded under,
// so an edit replaces what was loaded from the files before it. It is not the
// config revision a tool's identity carries (`@tools/liveTools`).

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Option,
  Order,
  type PlatformError,
} from 'effect';
import { LRUCache } from 'lru-cache';

// Local imports - utilities
import { sha256, sha256Hex } from '@utils/core/idHash';
import { isPathWithin } from '@utils/core/pathCore';

// Local imports - plugin reading
import { PluginError } from './pluginManifest';

/** How recent a modification keeps a file out of the hash cache. */
const RACY_MS = 2_000;

/**
 * Content hashes by (path, inode, size, mtime), for this process: a plugin's files
 * are digested at every step that loads it, and an unchanged file is read
 * once. An entry holds only a hash of the bytes its key names; past the
 * bound the least recently used go, so edits leave no unbounded trail.
 */
const ContentHashes = Context.Reference(
  '@texra-ai/worldline/PluginContentHashes',
  {
    defaultValue: () => new LRUCache<string, string>({ max: 10_000 }),
  },
);

/** One entry under a plugin's root, as `lstat` reads it. */
interface PluginEntry {
  readonly full: string;
  /** Its path from the plugin's root. */
  readonly relative: string;
  readonly info: FileSystem.File.Info;
}

/**
 * Visit what a plugin ships: every directory under its root before what the
 * directory holds, and every file and link, a link as itself and never
 * followed. A `.git` directory is skipped.
 */
const eachEntry = Effect.fnUntraced(function* (
  root: string,
  visit: (
    entry: PluginEntry,
  ) => Effect.Effect<void, PlatformError.PlatformError>,
) {
  const fs = yield* FileSystem.FileSystem;
  const walk = (
    dir: string,
  ): Effect.Effect<void, PlatformError.PlatformError> =>
    Effect.flatMap(fs.readDirectory(dir), (names) =>
      Effect.forEach(names, (name) => entry(dir, name), {
        concurrency: 8,
        discard: true,
      }),
    );
  // One `lstat` per entry; a directory's entries are read at once.
  const entry = Effect.fnUntraced(function* (dir: string, name: string) {
    const full = path.join(dir, name);
    const info = yield* fs.lstat(full);
    if (info.type === 'Directory' && name === '.git') return;
    yield* visit({ full, relative: path.relative(root, full), info });
    if (info.type === 'Directory') yield* walk(full);
  });
  yield* walk(root);
});

/**
 * sha256 over every file under the plugin root, as sorted `[path, sha256]`
 * pairs; a symlink digests its target text rather than following it. Any edit
 * inside the plugin, a script a server imports included, changes it.
 */
export const pluginDigest = Effect.fn('pluginDigest')(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const hashes = yield* ContentHashes;
  const files: [string, string][] = [];
  yield* eachEntry(
    root,
    Effect.fnUntraced(function* ({ full, relative, info }) {
      if (info.type === 'SymbolicLink') {
        files.push([relative, `-> ${yield* fs.readLink(full)}`]);
        return;
      }
      if (info.type !== 'File') return;
      const mtime = Option.getOrUndefined(info.mtime)?.getTime();
      // git's racy rule: a file modified within RACY_MS of now may be
      // written again under the same (rounded) mtime and size, so it is
      // hashed fresh and not cached; nor is one with no mtime.
      const cacheable =
        mtime !== undefined &&
        (yield* Clock.currentTimeMillis) - mtime > RACY_MS;
      const key = cacheable
        ? `${full}\0${Option.getOrElse(info.ino, () => '')}\0${info.size}\0${mtime}`
        : undefined;
      let hash = key === undefined ? undefined : hashes.get(key);
      if (hash === undefined) {
        hash = sha256Hex(yield* fs.readFile(full));
        if (key !== undefined) hashes.set(key, hash);
      }
      files.push([relative, hash]);
    }),
  ).pipe(
    Effect.mapError(
      (error) =>
        new PluginError({
          message: `Could not read the plugin at ${root}: ${error.message}`,
        }),
    ),
  );
  return sha256(files.toSorted(([a], [b]) => Order.String(a, b)));
});

/**
 * Copy what the plugin at `root` ships into the new directory `dest`: the
 * files the digest reads, as they are when the copy is made, so nothing
 * written to `root` afterwards reaches it. The copy is not digested: a
 * write between the read of its digest and this copy is copied with the
 * rest. A link to something the plugin ships points at the
 * copy of it, and any other link at what it pointed at.
 */
export const copyPlugin = Effect.fn('pluginDigest.copyPlugin')(
  function* (root: string, dest: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dest);
    yield* eachEntry(
      root,
      Effect.fnUntraced(function* ({ full, relative, info }) {
        const to = path.join(dest, relative);
        if (info.type === 'Directory') yield* fs.makeDirectory(to);
        else if (info.type === 'File') yield* fs.copyFile(full, to);
        else if (info.type === 'SymbolicLink') {
          const target = path.resolve(
            path.dirname(full),
            yield* fs.readLink(full),
          );
          // Windows reads a link (a junction to a linked dependency, say)
          // without letting an unelevated process make one: there the copy
          // holds what the link pointed at instead.
          yield* fs
            .symlink(
              isPathWithin(root, target)
                ? path.join(dest, path.relative(root, target))
                : target,
              to,
            )
            .pipe(
              Effect.catchIf(
                (error) => error.reason._tag === 'PermissionDenied',
                (error) =>
                  Effect.logWarning(
                    `Could not link ${relative} in the plugin's copy, so it is copied: ${error.message}`,
                  ).pipe(Effect.andThen(fs.copy(target, to))),
              ),
            );
        }
      }),
    );
  },
  Effect.mapError(
    (error) =>
      new PluginError({
        message: `Could not copy the plugin: ${error.message}`,
      }),
  ),
);
