/**
 * Locating the native Claude Code CLI binary. The SDK bundles its own
 * platform binary as an optional dependency, but in a packaged Electron/VSIX
 * build it cannot resolve that binary via Node's package resolution. We
 * probe Electron's `app.asar.unpacked` resources, the local `node_modules`,
 * the global npm prefix, and PATH (in that priority order) and pass the
 * result as `pathToClaudeCodeExecutable` to `query()`. A found path is kept
 * while the plugin's process layer is up.
 */

import * as path from 'node:path';

import { Effect } from 'effect';

import { IS_WINDOWS } from '@texra-ai/worldline/node';

import { binaryIfPresent, findCliBinary } from './vendorPackages';

/**
 * Platform key → npm package names for the bundled `claude` binary.
 * Linux has separate glibc and musl packages; trying both keeps the resolver
 * independent of libc detection.
 */
const PLATFORM_PACKAGES: Record<string, readonly string[]> = {
  'linux-x64': [
    '@anthropic-ai/claude-agent-sdk-linux-x64',
    '@anthropic-ai/claude-agent-sdk-linux-x64-musl',
  ],
  'linux-arm64': [
    '@anthropic-ai/claude-agent-sdk-linux-arm64',
    '@anthropic-ai/claude-agent-sdk-linux-arm64-musl',
  ],
  'darwin-x64': ['@anthropic-ai/claude-agent-sdk-darwin-x64'],
  'darwin-arm64': ['@anthropic-ai/claude-agent-sdk-darwin-arm64'],
  'win32-x64': ['@anthropic-ai/claude-agent-sdk-win32-x64'],
  'win32-arm64': ['@anthropic-ai/claude-agent-sdk-win32-arm64'],
};

/** Native CLI binary filename for the current platform. */
const CLAUDE_BINARY_NAME = IS_WINDOWS ? 'claude.exe' : 'claude';

const platformPackages =
  PLATFORM_PACKAGES[`${process.platform}-${process.arch}`];

/** How the `claude` binary is looked up on this platform: the key its found
 *  path is kept under. */
const CLAUDE_BINARY =
  platformPackages === undefined
    ? undefined
    : Object.freeze({
        platformPackages: Object.freeze([...platformPackages]),
        // The platform binary sits directly in the platform-package directory.
        binaryInPlatformPackage: (platformPkgDir: string) =>
          binaryIfPresent(path.join(platformPkgDir, CLAUDE_BINARY_NAME)),
        globalPackage: '@anthropic-ai/claude-agent-sdk',
        pathCommand: 'claude',
      });

/**
 * Locate the native Claude Code CLI binary. A found path is kept while the
 * plugin's process layer is up; a miss is retried, so an install made
 * meanwhile is picked up.
 *
 * The caller should pass the result as `pathToClaudeCodeExecutable` to the
 * SDK's `query()` options. Returning `undefined` lets the SDK fall back to
 * its own resolution.
 */
export function findClaudeBinaryPath() {
  return CLAUDE_BINARY === undefined
    ? Effect.undefined
    : findCliBinary(CLAUDE_BINARY);
}
