// Installing Claude Code and Codex plugins: fetch or reference one, pin it,
// and record it in `plugins.installed`, the one install record the
// CLI, the extension and the desktop read and write. Nothing from a plugin
// runs here: git only fetches, and an install records the plugin disabled
// until the user enables it and trusts the version it is at (`./pluginTrust`).

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Result, Schema } from 'effect';
import {
  OWN_PROGRAM_PREFIX,
  SkillNameSchema,
  type InstalledPlugin,
} from '@shared/schemas';
import { meansAbsent, pathExists } from '@utils/files/fsEntryExists';
import { expandHome, readHomeDirectory } from '@utils/system/platformPaths';

// Local imports - shared contracts

// Local imports - plugin install record, reading and git
import {
  findInstalled,
  modifyInstalled,
  readInstalled,
  updateInstalled,
  type PluginEnv,
} from './installRecord';
import { readPluginCandidates, type PluginCandidate } from './marketplace';
import { describeProvides } from './nativeEntry';
import { pluginDataDir } from './pluginHooks';
import {
  describeHook,
  disablePlugin,
  enablePlugin,
  reviewPlugin,
  listPlugins,
  readInstalledPluginLoad,
  rereadPlugin,
} from './pluginTrust';
import { checkoutDetached, fetchPinned } from './pluginGit';
import {
  ioError,
  PluginError,
  PluginRequestError,
  readPlugin,
} from './pluginManifest';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** Where a plugin comes from, as the user named it. */
export type PluginOrigin =
  | { readonly kind: 'git'; readonly url: string; readonly ref?: string }
  | { readonly kind: 'local'; readonly path: string };

/** `<global storage>/plugins`: each fetched plugin lives in `<name>/` here. */
const pluginsDir = ({ globalStorage }: Pick<PluginEnv, 'globalStorage'>) =>
  path.join(globalStorage, 'plugins');

/** The managed directory a fetched plugin named `name` lives in. */
const managedDir = (env: Pick<PluginEnv, 'globalStorage'>, name: string) =>
  path.join(pluginsDir(env), name);

/** Where the processes over `globalStorage` copy the native code they load
 *  (`@tools/nativePlugins`): beside the managed plugins, under a name no
 *  plugin has. */
export const nativeCopiesDir = (globalStorage: string) =>
  path.join(pluginsDir({ globalStorage }), '.native');

// Remote transports only: a local repository is installed by its path, so a
// marketplace cannot name `file://` to copy another checkout on this machine.
const GIT_URL = /^(?:(?:https?|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/;
/** A ref git takes as a plain name: no leading dash, no option smuggling. */
const SAFE_REF = /^[\w][\w./-]*$/;

const GITHUB_SHORTHAND =
  /^(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@([^@\s]+))?$/;

/**
 * Parse a source as a user types it: `github.com/<owner>/<repo>[@ref]`, a
 * git URL, or a local directory, relative to `cwd`. Refused before anything
 * runs, so a bad source is the user's mistake to correct. `ref` (the CLI's
 * `--ref`) applies to git sources only.
 */
function parsePluginOrigin(
  input: string,
  cwd: string,
  ref: string | undefined,
): Result.Result<PluginOrigin, PluginRequestError> {
  const refuse = (message: string) =>
    Result.fail(new PluginRequestError({ message }));
  const github = GITHUB_SHORTHAND.exec(input);
  const pinned = github?.[3];
  if (pinned !== undefined && ref !== undefined)
    return refuse(
      `Give the ref once: either ${input} or --ref ${ref}, not both.`,
    );
  const gitRef = pinned ?? ref;
  if (gitRef !== undefined && !SAFE_REF.test(gitRef))
    return refuse(`"${gitRef}" is not a git branch, tag or commit.`);
  const pin = gitRef ? { ref: gitRef } : {};
  if (github)
    return Result.succeed({
      kind: 'git',
      url: `https://github.com/${github[1]}/${github[2]}.git`,
      ...pin,
    });
  if (GIT_URL.test(input))
    return Result.succeed({ kind: 'git', url: input, ...pin });
  if (/^[a-z][\w+.-]*:\/\//i.test(input))
    return refuse(
      `${input} is not a remote git URL (https, ssh or git). Install a local plugin by its directory path.`,
    );
  if (ref !== undefined) return refuse('--ref applies to git sources only.');
  let expanded = input;
  if (input.startsWith('~')) {
    const home = readHomeDirectory();
    if (Result.isFailure(home))
      return refuse(
        `${input} names the home directory, which does not resolve: ${home.failure.message}`,
      );
    expanded = expandHome(input, home.success);
  }
  return Result.succeed({ kind: 'local', path: path.resolve(cwd, expanded) });
}

const removeDir = (dir: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.remove(dir, { recursive: true, force: true }),
  ).pipe(Effect.mapError(ioError));

/** Cleanup after a failure: a directory left behind is named, not hidden. */
const cleanupDir = (dir: string) =>
  removeDir(dir).pipe(
    Effect.catch((error) =>
      Effect.logWarning(`Could not remove ${dir}: ${error.message}`),
    ),
  );

/** Where the plugins of one fetch came from. */
type Fetched =
  | { readonly kind: 'local' }
  | {
      readonly kind: 'git';
      readonly url: string;
      readonly ref?: string;
      readonly commit: string;
    };

interface InstallRun {
  readonly env: PluginEnv;
  /** Names claimed earlier in this install. */
  readonly taken: Set<string>;
  /** Managed directories this install created, removed if it fails. */
  readonly created: string[];
}

const nameTaken = (name: string) =>
  new PluginRequestError({
    message: `A plugin named ${name} is already installed. Update it, or remove it first.`,
  });

function claimName(run: InstallRun, name: string) {
  // A plugin's program is `<plugin>:<name>`, so a plugin named like the
  // prefix of an agent's own programs would read as their writer.
  if (name === OWN_PROGRAM_PREFIX)
    return Effect.fail(
      new PluginRequestError({
        message: `A plugin cannot be named "${name}": that name is reserved for an agent's own programs.`,
      }),
    );
  if (run.taken.has(name)) return Effect.fail(nameTaken(name));
  run.taken.add(name);
  return Effect.void;
}

/** What a marketplace entry says of a plugin, kept for one with no manifest
 *  of its own. */
const standIn = ({ entry }: Extract<PluginCandidate, { kind: 'dir' }>) => ({
  ...(entry?.version ? { version: entry.version } : {}),
  ...(entry?.description ? { description: entry.description } : {}),
  ...(entry?.skills ? { skills: entry.skills } : {}),
});

const installFromRoot = Effect.fn('installFromRoot')(function* (
  root: string,
  fetched: Fetched,
  only: readonly string[],
  run: InstallRun,
  nested: boolean,
): Effect.fn.Return<
  InstalledPlugin[],
  PluginError | PluginRequestError,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const candidates: readonly PluginCandidate[] = yield* readPluginCandidates(
    root,
    only,
  );
  const records: InstalledPlugin[] = [];
  for (const candidate of candidates) {
    if (candidate.kind === 'git') {
      if (nested) {
        return yield* new PluginError({
          message: `${candidate.url} is listed by a marketplace that was itself listed by one; only one level is followed.`,
        });
      }
      for (const record of yield* installOrigin(candidate, [], run, true))
        records.push(record);
      continue;
    }
    const plugin = yield* readPlugin(candidate.dir, candidate.entry);
    yield* claimName(run, plugin.name);
    let location: Pick<InstalledPlugin, 'source' | 'path' | 'ref' | 'commit'> =
      {
        source: candidate.dir,
        path: candidate.dir,
      };
    if (fetched.kind === 'git') {
      // Each fetched plugin gets its own managed copy of the checkout, so
      // update and remove act on one plugin without touching another.
      const dest = managedDir(run.env, plugin.name);
      // A plain mkdir claims the directory: it fails if anything is there.
      yield* fs.makeDirectory(dest).pipe(
        Effect.mapError((error) =>
          error.reason._tag === 'AlreadyExists'
            ? new PluginError({
                message: `${dest} already exists but no installed plugin records it. Delete it, then install again.`,
              })
            : ioError(error),
        ),
      );
      run.created.push(dest);
      // The checkout holds no symlinks (`checkoutDetached` writes them as
      // plain files), so the copy has none to rewrite.
      yield* fs.copy(root, dest).pipe(Effect.mapError(ioError));
      location = {
        source: fetched.url,
        ...(fetched.ref ? { ref: fetched.ref } : {}),
        commit: fetched.commit,
        path: path.join(dest, path.relative(root, candidate.dir)),
      };
    }
    records.push({
      name: plugin.name,
      ...location,
      ...standIn(candidate),
      enabled: false,
    });
  }
  return records;
});

function installOrigin(
  origin: PluginOrigin,
  only: readonly string[],
  run: InstallRun,
  nested: boolean,
): Effect.Effect<
  InstalledPlugin[],
  PluginError | PluginRequestError,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  if (origin.kind === 'local') {
    // Nothing there is a mistyped source; any other failure is the read's.
    return FileSystem.FileSystem.use((fs) => fs.realPath(origin.path)).pipe(
      Effect.mapError((error) =>
        meansAbsent(error)
          ? new PluginRequestError({
              message: `${origin.path} is not a directory, a git URL, or github.com/<owner>/<repo>.`,
            })
          : ioError(error),
      ),
      Effect.flatMap((root) =>
        installFromRoot(root, { kind: 'local' }, only, run, nested),
      ),
    );
  }
  // A marketplace names its git sources itself, so they pass the same checks
  // a typed source does before git sees them.
  if (
    !GIT_URL.test(origin.url) ||
    (origin.ref !== undefined && !SAFE_REF.test(origin.ref))
  ) {
    return Effect.fail(
      new PluginError({
        message: `Refusing git source ${origin.url}${origin.ref ? ` at "${origin.ref}"` : ''}: not a git URL and plain ref.`,
      }),
    );
  }
  // Fetch into a staging directory beside the managed ones; it is removed
  // however the install ends, and each plugin is copied out of it.
  return Effect.acquireUseRelease(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(pluginsDir(run.env), { recursive: true }).pipe(
        Effect.andThen(
          fs.makeTempDirectory({
            directory: pluginsDir(run.env),
            prefix: '.staging-',
          }),
        ),
      ),
    ).pipe(Effect.mapError(ioError)),
    (staging) =>
      fetchPinned(staging, origin.url, origin.ref).pipe(
        Effect.flatMap((commit) =>
          installFromRoot(
            staging,
            { kind: 'git', url: origin.url, ref: origin.ref, commit },
            only,
            run,
            nested,
          ),
        ),
      ),
    (staging) => cleanupDir(staging),
  );
}

/**
 * Install the plugin(s) `origin` offers and record them, disabled. The
 * record is written once, after every plugin is in place, and refuses a name
 * another install recorded meanwhile; a failure removes the managed
 * directories this install created and records nothing.
 */
const installPlugins = Effect.fn('installPlugins')(function* (
  origin: PluginOrigin,
  only: readonly string[],
  env: PluginEnv,
) {
  const installed = yield* readInstalled(env);
  const run: InstallRun = {
    env,
    taken: new Set(installed.map((plugin) => plugin.name)),
    created: [],
  };
  return yield* installOrigin(origin, only, run, false).pipe(
    Effect.tap((records) =>
      modifyInstalled(env, (current) => {
        const installed = new Set(current.map(({ name }) => name));
        const clash = records.find(({ name }) => installed.has(name));
        return clash === undefined
          ? Result.succeed([[...current, ...records], undefined] as const)
          : Result.fail(nameTaken(clash.name));
      }),
    ),
    Effect.onError(() => Effect.forEach(run.created, cleanupDir)),
  );
});

/**
 * Forget a plugin, and the trust given to it (one write: the trust is in its
 * record), then delete its managed directory. A local plugin is only
 * forgotten; its directory is the user's. A removal whose delete failed is
 * finished by removing again: with no record left, the leftover managed
 * directory or `plugin-data/<name>` is deleted. What the plugin wrote to
 * history stays there, kept unread while it is absent.
 */
const removePlugin = Effect.fn('removePlugin')(function* (
  name: string,
  env: PluginEnv,
) {
  const dir = managedDir(env, name);
  const dataDir = pluginDataDir(env.globalStorage, name);
  const plugin = yield* modifyInstalled(env, (current) => {
    const found = current.find((entry) => entry.name === name);
    return Result.succeed([
      current.filter((entry) => entry !== found),
      found,
    ] as const);
  });
  if (plugin === undefined) {
    // Only a name a plugin could have had names a managed directory: `..`
    // or `.` would name the plugins directory's parent or itself. The name
    // must already be canonical: the schema collapses whitespace, and
    // `notes ` is not the directory `notes`.
    const canonical = Schema.decodeUnknownResult(SkillNameSchema)(name);
    const leftover =
      Result.isSuccess(canonical) &&
      canonical.success === name &&
      (yield* FileSystem.FileSystem.use((fs) =>
        Effect.all([pathExists(fs, dir), pathExists(fs, dataDir)], {
          concurrency: 2,
        }),
      ).pipe(
        Effect.map((found) => found.some(Boolean)),
        Effect.mapError(ioError),
      ));
    if (!leftover)
      return yield* new PluginRequestError({
        message: `No plugin named ${name} is installed, and nothing of it is left to remove.`,
      });
  }
  // A local plugin's directory is the user's; a leftover one is managed.
  const local = plugin !== undefined && plugin.commit === undefined;
  if (!local) yield* removeDir(dir);
  yield* removeDir(dataDir);
  return plugin === undefined
    ? { name, path: dir, local, leftover: true }
    : { name, path: plugin.path, local, leftover: false };
});

/** One plugin's update: the commits a fetched plugin moved between; a local
 *  plugin, which is only reread, has none. */
export interface PluginUpdate {
  readonly name: string;
  readonly fetched?: { readonly from: string; readonly to: string };
}

/**
 * Update the named plugins, or every one. A fetched plugin refetches its ref
 * into its managed directory and pins the new commit; a local plugin, which
 * every read takes from its folder as it is, is only checked to read. Each
 * plugin is recorded as soon as it is updated, and one whose new commit
 * cannot be read is checked back out at its recorded commit, so the record
 * and the directory never disagree. An enabled plugin stays enabled; a new version,
 * or a change to what it runs, loads only once the user trusts it.
 */
const updatePlugins = Effect.fn('updatePlugins')(function* (
  names: readonly string[],
  env: PluginEnv,
) {
  const installed = yield* readInstalled(env);
  const targets =
    names.length === 0
      ? installed
      : yield* Effect.forEach(names, (name) =>
          Effect.fromResult(findInstalled(installed, name)),
        );
  return yield* Effect.forEach(
    targets,
    Effect.fnUntraced(function* (plugin) {
      const dir = managedDir(env, plugin.name);
      const commit =
        plugin.commit === undefined
          ? undefined
          : yield* fetchPinned(dir, plugin.source, plugin.ref);
      // The new checkout must read as a plugin, or the record would pin a
      // commit no host can load.
      yield* rereadPlugin(plugin).pipe(
        Effect.tapError(() =>
          plugin.commit === undefined
            ? Effect.void
            : checkoutDetached(dir, plugin.commit).pipe(
                // The reread failure is the one to report; a failed restore
                // is named beside it.
                Effect.catch((error) =>
                  Effect.logWarning(
                    `Could not restore ${dir} to ${plugin.commit}: ${error.message}`,
                  ),
                ),
              ),
        ),
      );
      if (commit !== undefined)
        yield* updateInstalled(env, plugin.name, (found) => ({
          ...found,
          commit,
        }));
      const update: PluginUpdate = {
        name: plugin.name,
        ...(plugin.commit !== undefined &&
          commit !== undefined && {
            fetched: { from: plugin.commit, to: commit },
          }),
      };
      return update;
    }),
  );
});

/**
 * The Claude Code and Codex plugins installed for every host: the one
 * install record in a session's global state, the trust given to each, and
 * the managed plugins under its global storage, which the storage root the
 * host opened derives. Each operation takes those roots (`PluginEnv`; a
 * session's `WorkspaceRoots` is one), so a host acts on the record its
 * process opened.
 */
export const InstalledPlugins = Object.freeze({
  /** Parse a source as a user types it, refused before anything runs. */
  origin: parsePluginOrigin,
  /** Install what an origin offers, recorded disabled until trusted. */
  install: installPlugins,
  /** Refetch and reread the named plugins, or every one. */
  update: updatePlugins,
  /** Forget a plugin and its trust, and delete its managed directory and
   *  plugin data; a local plugin's own directory is left in place. */
  remove: removePlugin,
  /** Every installed plugin, as a listing reports it now. */
  list: listPlugins,
  /** Enable a plugin, asking `confirm` to trust it unless it already is. */
  enable: enablePlugin,
  /** A plugin's review as it is now, whether it is trusted as it is and
   *  whether it is enabled. */
  review: reviewPlugin,
  /** Disable a plugin; it stays installed, pinned and trusted. */
  disable: disablePlugin,
  /** The records of the plugins that load now: enabled, and trusted as
   *  they are. Never fails; a fault loads none. */
  loaded: (env: Pick<PluginEnv, 'globalState'>) =>
    Effect.map(readInstalledPluginLoad(env), ({ loadable }) =>
      loadable.map(({ record }) => record),
    ),
  /** A hook's event, matcher and command, as the trust review shows it. */
  describeHook,
  /** What a native entry's `provides` declares, as the trust review says it. */
  describeNative: describeProvides,
} as const);
