/**
 * Finding the native binaries of the Claude Code and Codex CLIs, which ship
 * as npm platform packages (e.g. @anthropic-ai/claude-agent-sdk-*,
 * @openai/codex-*). The SDKs resolve those relative to themselves, which
 * finds nothing in a packaged Electron app or VSIX.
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

/** The native binary of `config`'s CLI, or `undefined` to let the caller
 *  fall back to its own resolution. {@link CliBinaries} keeps a found path. */
const resolveBinary = Effect.fn('vendorPackages.resolveBinary')(function* (
  config: ResolveBinaryConfig,
) {
  const binaryFile = IS_WINDOWS ? `${config.command}.exe` : config.command;
  /** The binary in the first platform package `directoryOf` has one in. */
  const inPackages = Effect.fnUntraced(function* (
    directoryOf: (pkg: string) => Effect.Effect<string | undefined>,
  ) {
    for (const pkg of config.platformPackages) {
      const directory = yield* directoryOf(pkg);
      const binary =
        directory &&
        (yield* config.binaryInPlatformPackage(directory, binaryFile));
      if (binary) return binary;
    }
    return undefined;
  });
  const from = (baseDir: string) =>
    inPackages((pkg) => resolvePackageDir(baseDir, pkg));

  // A packaged app cannot execute binaries from inside app.asar.
  const resourcesPath = packagedElectronResourcesPath();
  if (resourcesPath !== undefined) {
    const unpacked = path.join(
      resourcesPath,
      'app.asar.unpacked',
      'node_modules',
    );
    const binary = yield* inPackages((pkg) =>
      Effect.succeed(path.join(unpacked, ...pkg.split('/'))),
    );
    if (binary) return binary;
  }

  // The local node_modules, in extension development. The agent package is an
  // ES-module bundle with no `__dirname` and no local tree of its own.
  if (typeof __dirname === 'string') {
    const binary = yield* from(path.join(__dirname, '..'));
    if (binary) return binary;
  }

  // The global npm prefix before PATH, as its binary matches the SDK. The
  // prefix depends on the environment (`NPM_CONFIG_PREFIX`), so it is asked
  // on every lookup that misses.
  const npm = yield* executeOutsideProject(['npm', 'prefix', '-g'], {
    timeout: 5000,
  });
  if (npm.success && npm.stdout) {
    const modules = path.join(
      'node_modules',
      ...config.globalPackage.split('/'),
    );
    for (const root of [path.join('lib', modules), modules]) {
      const binary = yield* from(path.join(npm.stdout, root));
      if (binary) return binary;
    }
  }

  // A native installer's or Homebrew's, which may not match the SDK.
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
 * its file is there. An availability probe of a plugin switched off runs
 * outside its layer, so it looks the binary up afresh.
 */
export const findCliBinary = Effect.fn('vendorPackages.findCliBinary')(
  function* (config: ResolveBinaryConfig) {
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
 * `undefined` when the package is not installed there, which Node reports by
 * throwing `MODULE_NOT_FOUND`. Any other failure is logged.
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
 * `binary` when a file is there, else `undefined`. The check follows
 * symlinks, so a dangling link counts as absent; a check that cannot answer
 * is logged and read as absent.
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
