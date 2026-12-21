/**
 * Helpers for the Codex tool.
 *
 * 1. `importCodexClass()` — import the Codex constructor from @openai/codex-sdk,
 *    which esbuild bundles into TeXRA.
 *
 * 2. `findCodexBinaryPath()` — locate the native Codex CLI binary. The SDK
 *    bundles its own `findCodexPath()` but it resolves `@openai/codex`
 *    relative to the SDK itself (inside the VSIX). Since we don't ship the
 *    130 MB platform binaries in the VSIX, we probe Electron's unpacked app
 *    resources, local node_modules, the global npm prefix, and PATH (in that
 *    priority order), then return the path for `codexPathOverride`. A found
 *    path is kept while the plugin's process layer is up.
 *
 * 3. `openCodexClient()` — a client over that binary, with the environment
 *    the CLI may see.
 */

import * as path from 'node:path';

import { Effect, type FileSystem, Option, Predicate } from 'effect';

import { inheritedEnv, IS_WINDOWS } from '@texra-ai/worldline/node';
import { asToolError, ToolError } from '@texra-ai/worldline/plugins';
import {
  binaryIfPresent,
  findCliBinary,
  importForeignSdk,
  resolvePackageDir,
} from './vendorPackages';
import type { AgentMcp } from './agentMcp';

type PlatformInfo = { pkg: string; triple: string };

// ---------------------------------------------------------------------------
// SDK import
// ---------------------------------------------------------------------------

/**
 * Import the Codex class from @openai/codex-sdk.
 *
 * The SDK is ESM-only, but esbuild converts it to CJS at build time (it must
 * NOT be listed in esbuild's `external` array). The dynamic import() here is
 * converted to require() by esbuild, so it works in VS Code's extension host.
 * That import is this module's one foreign edge, kept inline as a literal for
 * esbuild's benefit; {@link importForeignSdk} wraps everything downstream of
 * it (the shape shared with `importClaudeAgentSdk`).
 */
export function importCodexClass() {
  return importForeignSdk({
    load: () => import('@openai/codex-sdk'),
    exportName: 'Codex',
    specifier: '@openai/codex-sdk',
  });
}

// ---------------------------------------------------------------------------
// Binary resolution
// ---------------------------------------------------------------------------

/** Platform key → npm package name and target triple for the native binary. */
const PLATFORM_INFO: Record<string, PlatformInfo> = {
  'linux-x64': {
    pkg: '@openai/codex-linux-x64',
    triple: 'x86_64-unknown-linux-musl',
  },
  'linux-arm64': {
    pkg: '@openai/codex-linux-arm64',
    triple: 'aarch64-unknown-linux-musl',
  },
  'darwin-x64': {
    pkg: '@openai/codex-darwin-x64',
    triple: 'x86_64-apple-darwin',
  },
  'darwin-arm64': {
    pkg: '@openai/codex-darwin-arm64',
    triple: 'aarch64-apple-darwin',
  },
  'win32-x64': {
    pkg: '@openai/codex-win32-x64',
    triple: 'x86_64-pc-windows-msvc',
  },
  'win32-arm64': {
    pkg: '@openai/codex-win32-arm64',
    triple: 'aarch64-pc-windows-msvc',
  },
};

/** Native CLI binary filename for the current platform. */
const CODEX_BINARY_NAME = IS_WINDOWS ? 'codex.exe' : 'codex';

/**
 * Locate the native Codex binary inside a resolved package directory.
 * Current packages use `vendor/<triple>/bin/<binaryName>`; the second
 * candidate keeps older installs usable. When `platformPkgDir` is the
 * `@openai/codex` meta-package, follow its nested platform package.
 */
const codexBinaryInPlatformPackage = Effect.fn(
  'codexImport.codexBinaryInPlatformPackage',
)(function* (
  platformPkgDir: string,
  platformInfo: PlatformInfo,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem> {
  const findInPlatformPackage = Effect.fnUntraced(function* (
    packageDir: string,
  ) {
    const vendorDir = path.join(packageDir, 'vendor', platformInfo.triple);
    const found = yield* Effect.findFirst(
      [
        path.join(vendorDir, 'bin', CODEX_BINARY_NAME),
        path.join(vendorDir, 'codex', CODEX_BINARY_NAME),
      ],
      (candidate) =>
        binaryIfPresent(candidate).pipe(Effect.map(Predicate.isNotUndefined)),
    );
    return Option.getOrUndefined(found);
  });

  const direct = yield* findInPlatformPackage(platformPkgDir);
  if (direct) return direct;

  const nested = yield* resolvePackageDir(platformPkgDir, platformInfo.pkg);
  return nested === undefined
    ? undefined
    : yield* findInPlatformPackage(nested);
});

const platformInfo = PLATFORM_INFO[`${process.platform}-${process.arch}`];

/** How the `codex` binary is looked up on this platform: the key its found
 *  path is kept under. */
const CODEX_BINARY =
  platformInfo === undefined
    ? undefined
    : Object.freeze({
        platformPackages: Object.freeze([platformInfo.pkg, '@openai/codex']),
        binaryInPlatformPackage: (dir: string) =>
          codexBinaryInPlatformPackage(dir, platformInfo),
        // The `@openai/codex` meta-package depends on the platform package.
        globalPackage: '@openai/codex',
        pathCommand: 'codex',
      });

/**
 * Locate the native Codex CLI binary. A found path is kept while the
 * plugin's process layer is up; a miss is retried, so an install made
 * meanwhile is picked up.
 *
 * The caller should pass the result as `codexPathOverride` to the Codex
 * constructor.
 */
export function findCodexBinaryPath() {
  return CODEX_BINARY === undefined
    ? Effect.undefined
    : findCliBinary(CODEX_BINARY);
}

/**
 * A Codex client over the native binary, and the binary's path. The CLI gets
 * an explicit environment: the SDK would otherwise hand it all of
 * `process.env`, other providers' keys included, and what its commands print
 * comes back as a tool result. OPENAI_API_KEY stays: it is one of the CLI's
 * own sign-in routes.
 *
 * An SDK that will not import, a binary lookup that fails, or a client the
 * SDK refuses to build (with no binary found it looks for its own, and
 * throws when there is none) is the call's error, as Claude Code's are.
 */
export const openCodexClient = Effect.fn('codex.openClient')(function* (
  mcp?: AgentMcp,
) {
  const CodexClass = yield* importCodexClass().pipe(
    Effect.mapError(asToolError),
  );
  const codexPath = yield* findCodexBinaryPath().pipe(
    Effect.mapError(
      (failure) =>
        new ToolError(`Could not locate the Codex binary: ${failure.message}`, {
          cause: failure,
        }),
    ),
  );
  const env = yield* inheritedEnv('openai');
  const codex = yield* Effect.try({
    // The SDK flattens config into argv. Only the variable's name may go there.
    try: () =>
      new CodexClass({
        codexPathOverride: codexPath,
        env: mcp ? { ...env, TEXRA_MCP_TOKEN: mcp.token } : env,
        ...(mcp && {
          config: {
            // Only the MCP client needs this credential. Clear this one
            // variable in shells, preserving the user's filters and grants.
            shell_environment_policy: { set: { TEXRA_MCP_TOKEN: '' } },
            mcp_servers: {
              [mcp.name]: {
                url: mcp.url,
                bearer_token_env_var: 'TEXRA_MCP_TOKEN',
                required: true,
                // Codex exec cannot answer its own MCP prompts. Only these
                // names go to TeXRA, where the host reviews each change.
                enabled_tools: [...mcp.tools],
                default_tools_approval_mode: 'approve',
                tool_timeout_sec: 610,
              },
            },
          },
        }),
      }),
    catch: asToolError,
  });
  return { codex, codexPath };
});
