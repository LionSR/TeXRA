/** Locating the native Claude Code CLI binary. */

import * as path from 'node:path';

import { Effect } from 'effect';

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
        binaryInPlatformPackage: (platformPkgDir: string, binaryFile: string) =>
          binaryIfPresent(path.join(platformPkgDir, binaryFile)),
        globalPackage: '@anthropic-ai/claude-agent-sdk',
        command: 'claude',
      });

/** `undefined` lets the SDK fall back to its own resolution. */
export function findClaudeBinaryPath() {
  return CLAUDE_BINARY === undefined
    ? Effect.undefined
    : findCliBinary(CLAUDE_BINARY);
}
