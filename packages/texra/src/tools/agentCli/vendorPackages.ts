/**
 * Finding the native binaries of the Claude Code and Codex CLIs, which ship
 * as npm platform packages (e.g. @anthropic-ai/claude-agent-sdk-*,
 * @openai/codex-*). Both are found the same way:
 * - `resolveBinary()` — the 4-strategy native-binary probe, plus the identical
 *   Electron-detection and path-existence helpers it needs.
 * - `findCliBinary()` — `resolveBinary` with a found path kept while the
 *   plugin's process layer is up (`CliBinaries`).
 */

import { createRequire } from 'node:module';
import * as path from 'node:path';

import {
  Cache,
  Context,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from 'effect';

import { logFailure } from '@texra-ai/worldline/plugins';
import {
  CommandDirs,
  executeOutsideProject,
  IS_WINDOWS,
  pathExists,
  whichOnExtendedPath,
} from '@texra-ai/worldline/node';
import { ensureError } from '@texra-ai/worldline/schemas';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const CHANNEL = 'VendorPackages';

/** A vendor CLI's package or binary could not be looked up. */
class VendorPackageLookupFailed extends Schema.TaggedError<VendorPackageLookupFailed>()(
  'VendorPackageLookupFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** A foreign throw as a failed lookup, under the message it carried. */
const lookupFailed = (cause: unknown): VendorPackageLookupFailed =>
  new VendorPackageLookupFailed({ message: ensureError(cause).message, cause });

/**
 * `process.resourcesPath` when running inside a packaged Electron app;
 * undefined in development mode (`defaultApp === true`) and in
 * non-Electron runtimes (VS Code extension host, CLI, plain Node.js).
 */
function packagedElectronResourcesPath(): string | undefined {
  if (process.versions.electron == null) return undefined;
  if (
    Predicate.hasProperty(process, 'defaultApp') &&
    process.defaultApp === true
  )
    return undefined;
  return Predicate.hasProperty(process, 'resourcesPath') &&
    typeof process.resourcesPath === 'string'
    ? process.resourcesPath
    : undefined;
}

// ---------------------------------------------------------------------------
// 4-stage binary resolution
//
// The Claude Code and Codex tools both locate a native CLI binary shipped as
// npm platform packages via the same 4-stage probe: packaged Electron
// resources → local node_modules → global npm prefix → PATH. They differ only
// in package names, where the binary sits inside a resolved package, and the
// command name. `resolveBinary(config)` captures the shared skeleton and
// defers those specifics to the config.
// ---------------------------------------------------------------------------

interface ResolveBinaryConfig {
  /**
   * npm platform package names to probe for the current platform/arch (e.g.
   * `['@anthropic-ai/claude-agent-sdk-linux-x64']`).
   */
  readonly platformPackages: readonly string[];
  /**
   * Locate `binaryFile` (the command's file on this platform) inside a
   * resolved platform-package directory, returning its path if present or
   * `undefined`. Codex nests the binary under `vendor/<triple>/bin/` and may
   * follow a nested package through {@link resolvePackageDir}; Claude places
   * it directly in the package dir.
   */
  binaryInPlatformPackage(
    platformPkgDir: string,
    binaryFile: string,
  ): Effect.Effect<string | undefined, never, FileSystem.FileSystem>;
  /**
   * The package a global npm install puts under `npm prefix -g` (e.g.
   * `@openai/codex`), whose directory the platform packages are resolved
   * from: `<prefix>/lib/node_modules/<pkg>` on POSIX, `<prefix>/node_modules/<pkg>`
   * on Windows.
   */
  readonly globalPackage: string;
  /** The CLI's command (`claude`, `codex`): what the PATH lookup searches
   *  for, and inside a platform package its file, `<command>.exe` on
   *  Windows. */
  readonly command: string;
}

/** The CLI's file inside a platform package on this platform. */
const binaryFile = ({ command }: ResolveBinaryConfig): string =>
  IS_WINDOWS ? `${command}.exe` : command;

/**
 * Resolve a native CLI binary via the shared 4-stage probe. Returns the
 * resolved path, or `undefined` to let the caller fall back to its own
 * resolution. {@link CliBinaries} keeps a found path.
 */
const resolveBinary = Effect.fn('vendorPackages.resolveBinary')(function* (
  config: ResolveBinaryConfig,
): Effect.fn.Return<
  string | undefined,
  never,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  // Strategy 1: packaged Electron app.asar.unpacked resources
  // Highest priority when present — packaged apps cannot execute binaries
  // from inside app.asar.
  const resourcesPath = packagedElectronResourcesPath();
  if (resourcesPath != null) {
    const found = yield* Effect.findFirstFilter(
      config.platformPackages,
      (pkg) =>
        config
          .binaryInPlatformPackage(
            path.join(
              resourcesPath,
              'app.asar.unpacked',
              'node_modules',
              ...pkg.split('/'),
            ),
            binaryFile(config),
          )
          .pipe(Effect.map(Result.fromNullishOr(() => undefined))),
    );
    if (Option.isSome(found)) return found.value;
  }

  // Strategy 2: resolve from local project's node_modules
  // Preferred in VS Code extension development — matches package.json. The
  // agent package is an ES-module bundle with no `__dirname`: it has no local
  // tree of its own and goes on to the strategies below.
  const local =
    typeof __dirname === 'string'
      ? yield* resolveBinaryFromBase(path.join(__dirname, '..'), config)
      : undefined;
  if (local) return local;

  // Strategy 3: resolve from global npm prefix
  // Preferred over PATH because the npm-installed binary matches the SDK.
  //
  // `npm prefix -g` reports the global prefix, which belongs to no project.
  // It does depend on the environment the lookup runs with
  // (`NPM_CONFIG_PREFIX`), so it is asked on every lookup that misses and
  // never kept.
  const prefixResult = yield* executeOutsideProject(['npm', 'prefix', '-g'], {
    timeout: 5000,
  });
  const prefix = prefixResult.success ? prefixResult.stdout : undefined;
  if (prefix) {
    const packagePath = config.globalPackage.split('/');
    const found = yield* Effect.findFirstFilter(
      [
        path.join(prefix, 'lib', 'node_modules', ...packagePath),
        path.join(prefix, 'node_modules', ...packagePath),
      ],
      (root) =>
        resolveBinaryFromBase(root, config).pipe(
          Effect.map(Result.fromNullishOr(() => undefined)),
        ),
    );
    if (Option.isSome(found)) return found.value;
  }

  // Strategy 4: PATH lookup (native installer, Homebrew, manual install)
  // Fallback — may find an older version that doesn't match the SDK.
  return yield* executableOnPath(config.command);
});

/**
 * `command` on the search path with the app's directories, as a file an SDK
 * can spawn directly, or `undefined`: an npm shim alone is no find, so the CLI
 * reports "not found" with its install guide instead of resolving to a path
 * that fails at spawn time.
 */
export const executableOnPath = (command: string) =>
  Effect.map(
    CommandDirs,
    (dirs) =>
      whichOnExtendedPath(command, dirs(), { executable: true }) ?? undefined,
  );

/**
 * The binaries a CLI plugin found, by lookup config, kept while the plugin's
 * process layer is up (its `processLayer` serves `CliBinaries.layer`): a
 * probe spawns `npm prefix -g`. Concurrent lookups of one config share one
 * probe; a miss or a failed probe is not kept, so a CLI installed meanwhile
 * is found by the next lookup. A config is a module constant, its key.
 */
export class CliBinaries extends Context.Service<
  CliBinaries,
  Cache.Cache<ResolveBinaryConfig, string | undefined>
>()('@texra-ai/texra/tools/agentCli/CliBinaries') {
  static readonly layer = Layer.effect(
    CliBinaries,
    Cache.makeWith(resolveBinary, {
      capacity: Number.POSITIVE_INFINITY,
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value !== undefined
          ? Duration.infinity
          : Duration.zero,
    }),
  );
}

/**
 * The binary {@link resolveBinary} finds for `config`, through the plugin's
 * {@link CliBinaries} while its layer is up. A kept path is served only while
 * its file is there: one removed or moved since is looked up again, so an
 * uninstalled CLI reads as missing. An availability probe of a plugin
 * switched off runs outside its layer and never brings it up, so it looks
 * the binary up afresh.
 */
export const findCliBinary = Effect.fn('vendorPackages.findCliBinary')(
  function* (
    config: ResolveBinaryConfig,
  ): Effect.fn.Return<
    string | undefined,
    VendorPackageLookupFailed,
    ChildProcessSpawner | FileSystem.FileSystem
  > {
    const binaries = yield* Effect.serviceOption(CliBinaries);
    if (Option.isNone(binaries)) return yield* resolved(resolveBinary(config));
    const kept = yield* resolved(Cache.get(binaries.value, config));
    if (kept === undefined || (yield* binaryIfPresent(kept)) !== undefined)
      return kept;
    yield* Cache.invalidate(binaries.value, config);
    return yield* resolved(Cache.get(binaries.value, config));
  },
);

/** The probe steps are plain synchronous calls (Node module resolution,
 *  the PATH extension, `which.sync`); one that throws is a failed lookup
 *  the caller reports, not a crash of the calling fiber. */
const resolved = <R>(lookup: Effect.Effect<string | undefined, never, R>) =>
  Effect.catchDefect(lookup, (defect) => Effect.fail(lookupFailed(defect)));

/**
 * Directory of `pkg` as Node module resolution finds it from `baseDir`, or
 * `undefined` when the package is not installed there.
 *
 * Node reports "not installed" by throwing `MODULE_NOT_FOUND`, and that throw
 * is the answer, not a failure — every probe stage asks about packages that
 * are legitimately absent. Anything else (an unreadable or malformed
 * `package.json`, a permission error) is a real failure the probe would
 * otherwise report as a plain "not found", so it is logged before the probe
 * moves on.
 */
export function resolvePackageDir(
  baseDir: string,
  pkg: string,
): Effect.Effect<string | undefined> {
  return Effect.try({
    try: (): string | undefined => {
      const req = createRequire(path.join(baseDir, 'package.json'));
      return path.dirname(req.resolve(`${pkg}/package.json`));
    },
    catch: lookupFailed,
  }).pipe(
    Effect.catch(({ cause }) =>
      Predicate.hasProperty(cause, 'code') && cause.code === 'MODULE_NOT_FOUND'
        ? Effect.undefined
        : logFailure(
            CHANNEL,
            `Could not resolve ${pkg} from ${baseDir}`,
          )(cause).pipe(Effect.as(undefined)),
    ),
  );
}

/**
 * Resolve the platform package from `baseDir` via Node module resolution, then
 * locate the binary inside it. Returns the binary path if found.
 */
const resolveBinaryFromBase = Effect.fn('vendorPackages.resolveBinaryFromBase')(
  function* (
    baseDir: string,
    config: ResolveBinaryConfig,
  ): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem> {
    const found = yield* Effect.findFirstFilter(
      config.platformPackages,
      Effect.fnUntraced(function* (pkg) {
        const platformPkgDir = yield* resolvePackageDir(baseDir, pkg);
        if (platformPkgDir === undefined) return Result.failVoid;
        const binary = yield* config.binaryInPlatformPackage(
          platformPkgDir,
          binaryFile(config),
        );
        return binary ? Result.succeed(binary) : Result.failVoid;
      }),
    );
    return Option.getOrUndefined(found);
  },
);

/**
 * `binary` when a file is there, else `undefined`: how a platform package's
 * binary is found. The check follows symlinks, so a dangling link counts as
 * absent, as no executable can run through it; a check that cannot answer
 * is logged and read as absent, like a package Node cannot resolve.
 */
export function binaryIfPresent(
  binary: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> {
  return Effect.flatMap(FileSystem.FileSystem, (fs) =>
    pathExists(fs, binary),
  ).pipe(
    Effect.map((present) => (present ? binary : undefined)),
    Effect.catch((error) =>
      logFailure(
        CHANNEL,
        `Could not check for ${binary}`,
      )(error).pipe(Effect.as(undefined)),
    ),
  );
}
