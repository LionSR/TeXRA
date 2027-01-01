/** The native Codex CLI binary, and a client over it. */

import * as path from 'node:path';

import { Duration, Effect } from 'effect';

import { inheritedProjectEnv } from '@texra-ai/worldline/node';
import { asToolError, ToolError } from '@texra-ai/worldline/plugins';
import {
  binaryIfPresent,
  findCliBinary,
  resolvePackageDir,
} from './vendorPackages';
import { BOT_REQUEST_WITHIN } from '@texra/shared/session/botRequest';
import type { AgentMcp } from './agentMcp';

type PlatformInfo = { pkg: string; triple: string };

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

const platformInfo = PLATFORM_INFO[`${process.platform}-${process.arch}`];

/** How the `codex` binary is looked up on this platform: the key its found
 *  path is kept under. */
const CODEX_BINARY =
  platformInfo === undefined
    ? undefined
    : Object.freeze({
        platformPackages: Object.freeze([platformInfo.pkg, '@openai/codex']),
        binaryInPlatformPackage: Effect.fnUntraced(function* (
          packageDir: string,
          binaryFile: string,
        ) {
          const inPackage = (dir: string) =>
            binaryIfPresent(
              path.join(dir, 'vendor', platformInfo.triple, 'bin', binaryFile),
            );
          const direct = yield* inPackage(packageDir);
          if (direct) return direct;
          // The `@openai/codex` meta-package depends on the platform package.
          const nested = yield* resolvePackageDir(packageDir, platformInfo.pkg);
          return nested === undefined ? undefined : yield* inPackage(nested);
        }),
        globalPackage: '@openai/codex',
        command: 'codex',
      });

export function findCodexBinaryPath() {
  return CODEX_BINARY === undefined
    ? Effect.undefined
    : findCliBinary(CODEX_BINARY);
}

/** How long Codex waits for a call of a TeXRA tool: past the time a window
 *  has for one of the Bot's requests, so TeXRA's own answer, a failure
 *  included, comes first. */
const TOOL_TIMEOUT_SECONDS = Duration.toSeconds(
  Duration.sum(BOT_REQUEST_WITHIN, Duration.seconds(10)),
);

/**
 * A Codex client over the native binary. The CLI gets
 * an explicit environment: the SDK would otherwise hand it all of
 * `process.env`, other providers' keys included, and what its commands print
 * comes back as a tool result. OPENAI_API_KEY stays for a model provider the
 * user's Codex config reads it for; the CLI's own sign-in is CODEX_API_KEY.
 */
export const openCodexClient = Effect.fn('codex.openClient')(function* (
  mcp?: AgentMcp,
) {
  const { Codex } = yield* Effect.tryPromise({
    try: () => import('@openai/codex-sdk'),
    catch: asToolError,
  });
  const codexPath = yield* findCodexBinaryPath().pipe(
    Effect.mapError(
      (failure) =>
        new ToolError(`Could not locate the Codex binary: ${failure.message}`, {
          cause: failure,
        }),
    ),
  );
  const env = yield* inheritedProjectEnv('openai');
  return yield* Effect.try({
    // The SDK flattens config into argv. Only the variable's name may go there.
    try: () =>
      new Codex({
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
                tool_timeout_sec: TOOL_TIMEOUT_SECONDS,
              },
            },
          },
        }),
      }),
    catch: asToolError,
  });
});
