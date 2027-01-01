// What the trust in an installed plugin covers: a digest of every file the
// plugin ships and of what its MCP servers run or ask. That digest is not the
// config revision a tool's identity carries (`@tools/liveTools`): it changes
// when anything the plugin ships or runs changes, and a changed digest asks
// for trust again.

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
  Record as EffectRecord,
} from 'effect';
import { LRUCache } from 'lru-cache';

// Local imports - utilities
import { sha256, sha256Hex } from '@utils/core/idHash';
import { isPathWithin } from '@utils/core/pathCore';
import { realPathIfPresent } from '@utils/files/fsEntryExists';
import {
  CommandDirs,
  namesPath,
  pathValue,
  whichOnExtendedPath,
} from '@utils/system/platformPaths';

// Local imports - plugin reading
import type { ConfiguredHook } from './hookConfig';
import { envDigest, type McpServerConfig } from './mcpServers';
import { pinHook, type HookPin } from './pluginHooks';
import { PluginError, type ResolvedPlugin, shipsPath } from './pluginManifest';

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
 * Every file under the plugin root, as sorted `[path, sha256]` pairs; a
 * symlink digests its target text rather than following it. Any edit inside
 * the plugin, a script a server imports included, changes it.
 */
const pluginFiles = Effect.fn('pluginDigest.pluginFiles')(function* (
  root: string,
) {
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
  return files.toSorted(([a], [b]) => Order.String(a, b));
});

/**
 * Copy what the plugin at `root` ships into the new directory `dest`: the
 * files the digest reads, as they are when the copy is made, so nothing
 * written to `root` afterwards reaches it. The copy is not digested: a
 * write between the read that found the plugin trusted and this copy is
 * copied with the rest. A link to something the plugin ships points at the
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

/** A file a server names that the plugin does not ship: trusted by its
 *  resolved path, size and modification time, not its content. */
interface ExternalFile {
  readonly role: 'command' | 'file';
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number | null;
}

/**
 * The files a server runs or names and the plugin does not ship: the
 * executable its command resolves to (a path against the plugin, or a name
 * on the PATH its spawn runs it on: the entry's own, else the process's),
 * and each argument that is an existing file. They are not hashed, so an
 * upgraded runtime asks again without being read on every step, but their
 * content is not pinned. A command that resolves to nothing fails the
 * server's start, loudly; a path that is there but cannot be read fails
 * here. A server asked over HTTP runs none.
 */
const externalFiles = Effect.fn('pluginDigest.externalFiles')(
  function* (root: string, server: McpServerConfig) {
    if (server.type === 'http') return [];
    const fs = yield* FileSystem.FileSystem;
    const realRoot = yield* fs.realPath(root);
    const command = namesPath(server.command)
      ? path.resolve(root, server.command)
      : whichOnExtendedPath(server.command, (yield* CommandDirs)(), {
          path: pathValue(server.env),
        });
    const candidates: (readonly [ExternalFile['role'], string])[] = [
      ...(command === null ? [] : [['command', command] as const]),
      ...server.args.map((arg) => ['file', path.resolve(root, arg)] as const),
    ];
    // Each candidate resolves at once; the found files keep their order.
    const found = yield* Effect.forEach(
      candidates,
      Effect.fnUntraced(function* ([role, candidate]) {
        // An argument that names nothing is not a file; any other failure is.
        const real = yield* realPathIfPresent(fs, candidate);
        if (real === undefined || shipsPath(realRoot, real)) return [];
        const info = yield* fs.stat(real);
        return info.type === 'File'
          ? [
              {
                role,
                path: real,
                size: Number(info.size),
                mtimeMs: Option.getOrUndefined(info.mtime)?.getTime() ?? null,
              } satisfies ExternalFile,
            ]
          : [];
      }),
      { concurrency: 8 },
    );
    return found.flat();
  },
  Effect.mapError(
    (error) =>
      new PluginError({
        message: `Could not read what a plugin's server runs: ${error.message}`,
      }),
  ),
);

/** What a plugin runs beyond the files it ships, as its digest read it:
 *  each MCP server with the files outside the plugin it runs or names, and
 *  each hook with what trust pins of it. The trust review lists these, so
 *  a person is shown what the digest they trust covers. */
export interface PluginRuns {
  readonly servers: readonly {
    readonly server: McpServerConfig;
    readonly external: readonly ExternalFile[];
  }[];
  readonly hooks: readonly {
    readonly hook: ConfiguredHook;
    readonly pin: HookPin;
  }[];
}

/**
 * sha256 over what the plugin ships and runs: every file under its root;
 * each server's spec, its env or header values digested under the
 * per-install `key` (never the values themselves), and the files outside the plugin it runs
 * or names; and each hook's files outside the plugin, a script by its
 * content and a program on PATH by its path, size and date. Answered with
 * what it read of the servers and hooks (`runs`).
 */
export const pluginDigest = Effect.fn('pluginDigest')(function* (
  root: string,
  plugin: ResolvedPlugin,
  key: string,
) {
  // The three reads are independent, so they run at once.
  const { files, servers, hooks } = yield* Effect.all(
    {
      files: pluginFiles(root),
      servers: Effect.forEach(
        plugin.mcpServers,
        (server) =>
          Effect.map(externalFiles(root, server), (external) => ({
            server,
            external,
          })),
        { concurrency: 'unbounded' },
      ),
      hooks: Effect.forEach(
        plugin.hooks.hooks,
        (hook) => Effect.map(pinHook(root, hook), (pin) => ({ hook, pin })),
        { concurrency: 'unbounded' },
      ),
    },
    { concurrency: 'unbounded' },
  );
  const runs: PluginRuns = { servers, hooks };
  // The root as the plugin's manifest writes it, so an update that changes
  // nothing, whose checkout is another directory, does not ask again.
  const named = (text: string) =>
    text.replaceAll(root, '${CLAUDE_PLUGIN_ROOT}');
  return {
    digest: sha256({
      files,
      servers: servers.map(({ server, external }) =>
        server.type === 'http'
          ? {
              name: server.name,
              url: server.url,
              headers: envDigest(key, server.headers),
            }
          : {
              name: server.name,
              command: named(server.command),
              args: server.args.map(named),
              env: envDigest(key, EffectRecord.map(server.env, named)),
              external,
            },
      ),
      // Each hook's exact text, and what a static one runs outside the plugin.
      hooks: hooks.map(({ hook, pin }) => ({
        id: hook.id,
        command: hook.command,
        args: hook.args ?? null,
        pin,
      })),
    }),
    runs,
  };
});
