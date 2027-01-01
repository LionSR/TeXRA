// Installing Claude Code and Codex plugins: fetch or reference one, pin it,
// and record it in `plugins.records`, the one install record the
// CLI, the extension and the desktop read and write. Nothing from a plugin
// runs here: git only fetches, and an install records the plugin disabled
// until the user enables it and trusts the version it is at (`./pluginTrust`).

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Option,
  Result,
  Schema,
} from 'effect';
import {
  OWN_PROGRAM_PREFIX,
  SkillNameSchema,
  type InstalledPlugin,
} from '@shared/schemas';
import { isPathWithin } from '@utils/core/pathCore';
import { meansAbsent, pathExists } from '@utils/files/fsEntryExists';
import { expandHome, readHomeDirectory } from '@utils/system/platformPaths';

// Local imports - plugin install record, reading and git
import {
  modifyInstalled,
  namedInstalled,
  readInstalled,
  updateInstalled,
} from './installRecord';
import {
  githubCloneUrl,
  readPluginCandidates,
  type PluginCandidate,
} from './marketplace';
import { describeProvides } from './nativeEntry';
import { pluginDataDir } from './pluginHooks';
import {
  describeHook,
  disablePlugin,
  enablePlugin,
  listPlugins,
  readInstalledPluginLoad,
} from './pluginTrust';
import { checkoutDetached, fetchPinned } from './pluginGit';
import {
  ioError,
  PluginError,
  PluginRequestError,
  readInstalledPlugin,
  readPlugin,
} from './pluginManifest';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** Where a plugin comes from, read from the source a person typed. */
type PluginOrigin =
  | { readonly kind: 'git'; readonly url: string; readonly ref?: string }
  | { readonly kind: 'local'; readonly path: string };

/** What a person asks to install: the source as typed, the plugins to take
 *  from a marketplace (none: its one plugin), a git ref given apart from the
 *  source (`texra plugin install --ref`), and the folder a relative source
 *  resolves in (none: a local plugin is named by its absolute path). */
export interface PluginInstall {
  readonly source: string;
  readonly plugins: readonly string[];
  readonly ref?: string | undefined;
  readonly cwd?: string | undefined;
}

/** Each fetched plugin lives in `<name>/` here. `<global storage>/plugins`
 *  holds an earlier build's checkouts and is left alone. */
const pluginsDir = (globalStorage: string) =>
  path.join(globalStorage, 'installed-plugins');

/** The managed directory of the fetched plugin named `name`: one checkout
 *  per commit, each in a directory named for it. An update moves none to
 *  another commit, since an open step runs the hooks and servers of the one
 *  it opened with. */
const managedDir = (globalStorage: string, name: string) =>
  path.join(pluginsDir(globalStorage), name);

/** How long a replaced checkout is kept for the steps, of any process, that
 *  may still run from it. */
const REPLACED_KEPT_MS = Duration.toMillis('1 week');

/** Where the processes over `globalStorage` copy the native code they load
 *  (`@tools/nativePlugins`): beside the managed plugins, under a name no
 *  plugin has. */
export const nativeCopiesDir = (globalStorage: string) =>
  path.join(pluginsDir(globalStorage), '.native');

// Remote transports only: a local repository is installed by its path, so a
// marketplace cannot name `file://` to copy another checkout on this machine.
const GIT_URL = /^(?:(?:https|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/;
/** A ref git takes as a plain name: no leading dash, no option smuggling. */
const SAFE_REF = /^[\w][\w./-]*$/;

const GITHUB_SHORTHAND =
  /^(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@([^@\s]+))?$/;

/**
 * Parse a source as a user types it: `github.com/<owner>/<repo>[@ref]`, a
 * git URL, or a local directory, relative to `cwd`; with no `cwd` a local
 * directory is named by its absolute path. Refused before anything
 * runs, so a bad source is the user's mistake to correct. `ref` (the CLI's
 * `--ref`) applies to git sources only.
 */
function parsePluginOrigin(
  input: string,
  cwd: string | undefined,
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
      url: githubCloneUrl(`${github[1]}/${github[2]}`),
      ...pin,
    });
  if (GIT_URL.test(input))
    return Result.succeed({ kind: 'git', url: input, ...pin });
  if (/^[a-z][\w+.-]*:\/\//i.test(input))
    return refuse(
      `${input} is not a remote git URL (https, ssh or git). Install a local plugin by its directory path.`,
    );
  if (ref !== undefined) return refuse('--ref applies to git sources only.');
  const expanded = expandHome(
    input,
    Result.getOrUndefined(readHomeDirectory()),
  );
  if (expanded === undefined)
    return refuse(`${input} names the home directory, which does not resolve.`);
  if (cwd === undefined && !path.isAbsolute(expanded))
    return refuse(
      'No folder is open: give the plugin folder as an absolute path.',
    );
  return Result.succeed({
    kind: 'local',
    path:
      cwd === undefined ? path.resolve(expanded) : path.resolve(cwd, expanded),
  });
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

interface InstallRun {
  readonly globalStorage: string;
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
  origin: InstalledPlugin['origin'],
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
    let pluginPath = candidate.dir;
    if (origin.kind === 'git') {
      // Each fetched plugin gets its own managed copy of the checkout, so
      // update and remove act on one plugin without touching another.
      const managed = managedDir(run.globalStorage, plugin.name);
      // A plain mkdir claims the directory: it fails if anything is there.
      yield* fs.makeDirectory(managed).pipe(
        Effect.mapError((error) =>
          error.reason._tag === 'AlreadyExists'
            ? new PluginError({
                message: `${managed} already exists but no installed plugin records it. Delete it, then install again.`,
              })
            : ioError(error),
        ),
      );
      run.created.push(managed);
      const dest = path.join(managed, origin.commit);
      // The checkout holds no symlinks (`checkoutDetached` writes them as
      // plain files), so the copy has none to rewrite.
      yield* fs.copy(root, dest).pipe(Effect.mapError(ioError));
      pluginPath = path.join(dest, path.relative(root, candidate.dir));
    }
    records.push({
      name: plugin.name,
      origin,
      path: pluginPath,
      ...standIn(candidate),
      enabled: false,
    });
  }
  return records;
});

/** Run `use` on a new staging directory beside the managed ones, removed
 *  however it ends. */
const inStaging = <A, E, R>(
  globalStorage: string,
  use: (staging: string) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(pluginsDir(globalStorage), { recursive: true }).pipe(
        Effect.andThen(
          fs.makeTempDirectory({
            directory: pluginsDir(globalStorage),
            prefix: '.staging-',
          }),
        ),
      ),
    ).pipe(Effect.mapError(ioError)),
    use,
    cleanupDir,
  );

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
  // Each plugin is copied out of the one fetch.
  return inStaging(run.globalStorage, (staging) =>
    fetchPinned(staging, origin.url, origin.ref).pipe(
      Effect.flatMap((commit) =>
        installFromRoot(
          staging,
          {
            kind: 'git',
            url: origin.url,
            // The store refuses a present `undefined`, which is not JSON.
            ...(origin.ref !== undefined && { ref: origin.ref }),
            commit,
          },
          only,
          run,
          nested,
        ),
      ),
    ),
  );
}

/**
 * Install the plugin(s) the source of `request` offers and record them,
 * disabled. A source that is not one is refused before anything runs. The
 * record is written once, after every plugin is in place, and refuses a name
 * another install recorded meanwhile; a failure removes the managed
 * directories this install created and records nothing.
 */
const installPlugins = Effect.fn('installPlugins')(function* (
  request: PluginInstall,
  globalStorage: string,
) {
  const origin = yield* Effect.fromResult(
    parsePluginOrigin(request.source, request.cwd, request.ref),
  );
  const installed = yield* readInstalled;
  const run: InstallRun = {
    globalStorage,
    taken: new Set(installed.map((plugin) => plugin.name)),
    created: [],
  };
  return yield* installOrigin(origin, request.plugins, run, false).pipe(
    Effect.tap((records) =>
      modifyInstalled((current) => {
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
  globalStorage: string,
) {
  const dir = managedDir(globalStorage, name);
  const dataDir = pluginDataDir(globalStorage, name);
  const plugin = yield* modifyInstalled((current) => {
    const found = current.find((entry) => entry.name === name);
    return Result.succeed([
      current.filter((entry) => entry !== found),
      found,
    ] as const);
  });
  if (plugin === undefined) {
    // Only a name a plugin could have had names a managed directory: `..`
    // or `.` would name the plugins directory's parent or itself. The name
    // must already be canonical, since `notes ` is not the directory
    // `notes`: `Schema.is` tests the name as given, without the whitespace
    // collapse a decode would apply first.
    const leftover =
      Schema.is(SkillNameSchema)(name) &&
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
  const local = plugin?.origin.kind === 'local';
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
 * and, when the new commit reads as a plugin, is recorded at that commit's own
 * checkout in one write; a local plugin, which every read takes from its
 * folder as it is, is only checked to read. An enabled plugin stays enabled;
 * a new version, or a change to what it runs, loads only once the user trusts
 * it, and a step already open keeps the checkout it opened with.
 */
const updatePlugins = Effect.fn('updatePlugins')(function* (
  names: readonly string[],
  globalStorage: string,
) {
  const targets = yield* namedInstalled(yield* readInstalled, names);
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.forEach(
    targets,
    Effect.fnUntraced(
      function* (plugin) {
        const { name, origin } = plugin;
        if (origin.kind === 'local') {
          yield* readInstalledPlugin(plugin);
          return { name } satisfies PluginUpdate;
        }
        const managed = managedDir(globalStorage, name);
        const current = path.join(managed, origin.commit);
        if (!isPathWithin(current, plugin.path))
          return yield* new PluginRequestError({
            message: `${name} is at ${plugin.path}, not in its checkout of ${origin.commit}. Remove it, then install it again.`,
          });
        const at = (checkout: string) =>
          path.join(checkout, path.relative(current, plugin.path));
        // An update dates the checkout it replaces, below.
        const now = new Date(yield* Clock.currentTimeMillis);
        for (const entry of yield* fs.readDirectory(managed)) {
          const checkout = path.join(managed, entry);
          if (checkout === current) continue;
          const { mtime } = yield* fs.stat(checkout);
          if (Option.exists(mtime, (then) => +now - +then > REPLACED_KEPT_MS))
            yield* cleanupDir(checkout);
        }
        return yield* inStaging(
          globalStorage,
          Effect.fnUntraced(function* (staging) {
            const commit = yield* fetchPinned(staging, origin.url, origin.ref);
            // It must read as a plugin, or the record would pin a commit no
            // host can load.
            yield* readInstalledPlugin({ ...plugin, path: at(staging) });
            yield* fs.utimes(current, now, now);
            const checkout = path.join(managed, commit);
            // A commit it is at or was at: what was edited there is put back.
            if (yield* pathExists(fs, checkout))
              yield* checkoutDetached(checkout, commit);
            else yield* fs.rename(staging, checkout);
            yield* updateInstalled(plugin, (found) => ({
              ...found,
              path: at(checkout),
              origin: { ...origin, commit },
            }));
            return {
              name,
              fetched: { from: origin.commit, to: commit },
            } satisfies PluginUpdate;
          }),
        );
      },
      Effect.catchTag('PlatformError', (error) => Effect.fail(ioError(error))),
    ),
  );
});

/**
 * The Claude Code and Codex plugins installed for every host: the one
 * install record in the process's application state, the trust given to each,
 * and the managed plugins under the global storage. An operation that writes
 * or deletes a managed plugin takes that storage's path
 * (`WorkspaceRoots.globalStorage`).
 */
export const InstalledPlugins = Object.freeze({
  /** Install what a typed source offers, recorded disabled until trusted. */
  install: installPlugins,
  /** Refetch and reread the named plugins, or every one. */
  update: updatePlugins,
  /** Forget a plugin and its trust, and delete its managed directory and
   *  plugin data; a local plugin's own directory is left in place. */
  remove: removePlugin,
  /** The named plugins, or every one, as a listing reports them now. */
  list: listPlugins,
  /** Enable a plugin, asking `confirm` to trust it unless it already is. */
  enable: enablePlugin,
  /** Disable a plugin; it stays installed, pinned and trusted. */
  disable: disablePlugin,
  /** The records of the plugins that load now: enabled, and trusted as
   *  they are. Never fails; a fault loads none. */
  loaded: Effect.map(readInstalledPluginLoad, ({ loadable }) =>
    loadable.map(({ record }) => record),
  ),
  /** A hook's event, matcher and command, as the trust review shows it. */
  describeHook,
  /** What a native entry's `provides` declares, as the trust review says it. */
  describeNative: describeProvides,
} as const);
