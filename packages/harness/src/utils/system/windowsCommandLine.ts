import * as path from 'node:path';

import * as ChildProcess from 'effect/process/ChildProcess';

import which from 'which';

import { IS_WINDOWS, isPathName } from '@utils/system/platformPaths';

// cmd.exe escaping: quote each argument, then caret-escape the cmd
// metacharacters; a `.cmd`/`.bat` shim re-parses its line, so twice.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

// Every backslash of a run that precedes a quote or the closing quote is
// doubled, so the program reads the run as written and the quote as a quote
// (cross-spawn 7.0.6 doubles only the last one). The lookbehind starts a
// match only at the head of a run, which keeps the scan linear.
const BACKSLASHES_BEFORE_QUOTE = /(?<!\\)(\\+)(?="|$)/g;

function escapeCmdArgument(arg: string): string {
  const quoted = `"${arg
    .replaceAll(BACKSLASHES_BEFORE_QUOTE, '$1$1')
    .replaceAll('"', '\\"')}"`;
  return quoted.replaceAll(CMD_META, '^$1').replaceAll(CMD_META, '^$1');
}

/**
 * Node's spawn does no PATHEXT resolution and, since CVE-2024-27980, refuses
 * a `.cmd`/`.bat` without a shell. An `.exe`/`.com` hit is spawned by its
 * resolved path; a shim becomes one escaped `cmd.exe` line; a miss is spawned
 * as named and fails to start. The environment is plain text, since `which`
 * reads the child's PATH from it.
 */
function toWindowsCommand(
  argv0: string,
  args: readonly string[],
  options: Omit<ChildProcess.CommandOptions, 'env'> & {
    readonly env?: Record<string, string | undefined>;
  },
): ChildProcess.StandardCommand {
  // On the PATH the child is handed (`Path` on Windows), extended already.
  const resolved = which.sync(argv0, {
    nothrow: true,
    path: Object.entries(options.env ?? {}).find(([key]) =>
      isPathName(key),
    )?.[1],
    pathExt: process.env.PATHEXT,
  });
  if (resolved === null) return ChildProcess.make(argv0, args, options);
  if (!/\.(cmd|bat)$/i.test(resolved)) {
    return ChildProcess.make(resolved, args, options);
  }
  const line = [
    path.normalize(resolved).replaceAll(CMD_META, '^$1'),
    ...args.map(escapeCmdArgument),
  ].join(' ');
  return ChildProcess.make(line, { ...options, shell: true });
}

/**
 * A program run by its argv, found as this platform finds one: on Windows
 * through its PATHEXT lookup and `.cmd`/`.bat` shim line (above), elsewhere
 * as named. Every spawn of a program named by a person, a plugin or a
 * config (`npx` for an MCP server, a hook in exec form) goes through this,
 * so none of them is refused on Windows for being a shim.
 */
export function argvCommand(
  argv0: string,
  args: readonly string[],
  options: Omit<ChildProcess.CommandOptions, 'env'> & {
    readonly env?: Record<string, string | undefined>;
  },
): ChildProcess.StandardCommand {
  return IS_WINDOWS
    ? toWindowsCommand(argv0, args, options)
    : ChildProcess.make(argv0, args, options);
}
