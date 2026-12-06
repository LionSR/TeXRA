/**
 * Loading the Claude Code and Codex CLI vendor packages: both tools ship
 * their SDKs and native binaries as npm platform packages
 * (e.g. @anthropic-ai/claude-agent-sdk-*, @openai/codex-*).
 *
 * Both tools follow the same shapes and would otherwise drift:
 * - `importForeignSdk()` — wrap the one dynamic `import()` each tool makes:
 *   classify a missing package into install guidance, then resolve and
 *   validate its export across the ESM/CJS interop shapes esbuild can produce.
 * - `resolveBinary()` — the 4-strategy native-binary probe, plus the identical
 *   Electron-detection and path-existence helpers it needs.
 * - `findCliBinary()` — `resolveBinary` with a found path kept while the
 *   plugin's process layer is up (`CliBinaries`).
 *
 * NOTE: the `await import('<specifier>')` that loads each SDK stays inline in
 * the tool files on purpose — esbuild only rewrites dynamic `import()` to
 * `require()` when the specifier is a static string literal, so it cannot be
 * hoisted here. Only the post-import export resolution is shared.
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
import which from 'which';

import { logFailure } from '@texra-ai/worldline/plugins';
import {
  executeCommand,
  IS_WINDOWS,
  pathExists,
  withCommandDirs,
} from '@texra-ai/worldline/node';
import { ensureError } from '@texra-ai/worldline/schemas';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const CHANNEL = 'VendorPackages';

/** Whether `err` is a dynamic import's "module not found" (the CommonJS and
 *  ESM codes). */
export function isModuleNotFoundError(err: unknown): boolean {
  return (
    Predicate.hasProperty(err, 'code') &&
    (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND')
  );
}

/** A vendor CLI's SDK could not be imported, or its package or binary could
 *  not be looked up. */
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
// SDK import
// ---------------------------------------------------------------------------

/**
 * Import a vendor SDK's main export, classifying a missing package into
 * install guidance instead of a raw module-resolution error.
 *
 * `load` must be a thunk wrapping a literal `import('<specifier>')` written
 * in the caller's own file — esbuild only rewrites a dynamic `import()` to
 * `require()` when the specifier is a static string literal in that file, so
 * the import call itself cannot be hoisted here (see the file header). This
 * wraps everything downstream of that one foreign edge: a missing package is
 * re-stated as `notFoundMessage` with the original attached as `cause`, so
 * callers classify it off the cause chain rather than the message text.
 *
 * esbuild's CJS output for an ESM-only package can surface the named export
 * directly (`mod.exportName`), under `default` (`mod.default.exportName`), or
 * as `mod.default` itself; all three are checked and the result must be
 * callable. A missing or non-function export is a build-configuration error
 * (the package landed in esbuild's `external` array).
 */
export function importForeignSdk<M, K extends keyof M & string>(opts: {
  readonly load: () => Promise<M>;
  readonly notFoundMessage: string;
  readonly exportName: K;
  readonly specifier: string;
  readonly errorLabel: string;
}): Effect.Effect<M[K], VendorPackageLookupFailed> {
  return Effect.tryPromise({
    try: opts.load,
    catch: (err) =>
      isModuleNotFoundError(err)
        ? new VendorPackageLookupFailed({
            message: opts.notFoundMessage,
            cause: err,
          })
        : lookupFailed(err),
  }).pipe(
    Effect.flatMap((mod) => {
      // The bundler's interop shape is not what the module's type declares,
      // so the lookup reads the namespace as the unknown value it is at
      // runtime.
      const namespace: unknown = mod;
      const fromDefault = Predicate.hasProperty(namespace, 'default')
        ? namespace.default
        : undefined;
      const value =
        (Predicate.hasProperty(namespace, opts.exportName)
          ? namespace[opts.exportName]
          : undefined) ??
        (Predicate.hasProperty(fromDefault, opts.exportName)
          ? fromDefault[opts.exportName]
          : undefined) ??
        fromDefault;
      // cast: a callable export is the SDK entry the module's type names at `K`.
      if (typeof value === 'function') return Effect.succeed(value as M[K]);
      const keys = Predicate.isObjectKeyword(namespace)
        ? Object.keys(namespace).join(', ')
        : '';
      return Effect.fail(
        new VendorPackageLookupFailed({
          message:
            `${opts.errorLabel} not found in ${opts.specifier}. Module keys: [${keys}]. ` +
            `Ensure ${opts.specifier} is NOT in esbuild externals.`,
        }),
      );
    }),
  );
}

// ---------------------------------------------------------------------------
// 4-stage binary resolution
//
// The Claude Code and Codex tools both locate a native CLI binary shipped as
// npm platform packages via the same 4-stage probe: packaged Electron
// resources → local node_modules → global npm prefix → PATH. They differ only
// in package names, where the binary sits inside a resolved package, and the
// PATH command name. `resolveBinary(config)` captures the shared skeleton and
// defers those specifics to the config.
// ---------------------------------------------------------------------------

interface ResolveBinaryConfig {
  /**
   * npm platform package names to probe for the current platform/arch (e.g.
   * `['@anthropic-ai/claude-agent-sdk-linux-x64']`).
   */
  readonly platformPackages: readonly string[];
  /**
   * Locate the binary inside a resolved platform-package directory, returning
   * its path if present or `undefined`. Codex nests the binary under
   * `vendor/<triple>/bin/` (older packages: `vendor/<triple>/codex/`) and may
   * follow a nested package through {@link resolvePackageDir}; Claude places
   * it directly in the package dir.
   */
  binaryInPlatformPackage(
    platformPkgDir: string,
  ): Effect.Effect<string | undefined, never, FileSystem.FileSystem>;
  /**
   * The package a global npm install puts under `npm prefix -g` (e.g.
   * `@openai/codex`), whose directory the platform packages are resolved
   * from: `<prefix>/lib/node_modules/<pkg>` on POSIX, `<prefix>/node_modules/<pkg>`
   * on Windows.
   */
  readonly globalPackage: string;
  /** Command name for the PATH lookup (e.g. `claude`, `codex`). */
  readonly pathCommand: string;
}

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
  // `npm prefix -g` reports the global prefix, which does not depend on the
  // directory it is asked from: the process cwd, not a workspace root, and
  // no workspace settings either. It does depend on the environment the
  // lookup runs with (a project's `.env` may set `NPM_CONFIG_PREFIX`), so
  // it is asked on every lookup that misses and never kept.
  const prefixResult = yield* executeCommand(['npm', 'prefix', '-g'], {
    cwd: process.cwd(),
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
  //
  // The SDK spawns the binary directly, so only a real executable is usable.
  // `npm install -g` writes three shims next to each other — `claude`,
  // `claude.cmd` and `claude.ps1` — and none of them can be spawned on
  // Windows: the first is a POSIX sh script for Git Bash, and the other two
  // need a shell. Restricting PATHEXT to `.EXE` rejects all three, so the
  // tool reports "not found" with its install guide instead of resolving to
  // a path that fails at spawn time.
  const { PATH } = yield* withCommandDirs({ PATH: process.env.PATH });
  return (
    which.sync(config.pathCommand, {
      nothrow: true,
      path: PATH,
      ...(IS_WINDOWS ? { pathExt: '.EXE' } : {}),
    }) ?? undefined
  );
});

/**
 * The binaries a CLI plugin found, by lookup config, kept while the plugin's
 * process layer is up (its `processLayer` serves {@link cliBinariesLayer}): a
 * probe spawns `npm prefix -g`. Concurrent lookups of one config share one
 * probe; a miss or a failed probe is not kept, so a CLI installed meanwhile
 * is found by the next lookup. A config is a module constant, its key.
 */
export class CliBinaries extends Context.Service<
  CliBinaries,
  Cache.Cache<ResolveBinaryConfig, string | undefined>
>()('@texra-ai/texra/tools/agentCli/CliBinaries') {}

export const cliBinariesLayer = Layer.effect(
  CliBinaries,
  Cache.makeWith(resolveBinary, {
    capacity: Number.POSITIVE_INFINITY,
    timeToLive: (exit) =>
      Exit.isSuccess(exit) && exit.value !== undefined
        ? Duration.infinity
        : Duration.zero,
  }),
);

/**
 * The binary {@link resolveBinary} finds for `config`, through the plugin's
 * {@link CliBinaries} while its layer is up. An availability probe of a
 * plugin switched off runs outside its layer and never brings it up, so it
 * looks the binary up afresh.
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
    return yield* (
      Option.isSome(binaries)
        ? Cache.get(binaries.value, config)
        : resolveBinary(config)
    ).pipe(
      // The probe steps are plain synchronous calls (Node module resolution,
      // the PATH extension, `which.sync`); one that throws is a failed
      // lookup the caller reports, not a crash of the calling fiber.
      Effect.catchDefect((defect) => Effect.fail(lookupFailed(defect))),
    );
  },
);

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
      isModuleNotFoundError(cause)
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
        const binary = yield* config.binaryInPlatformPackage(platformPkgDir);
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
