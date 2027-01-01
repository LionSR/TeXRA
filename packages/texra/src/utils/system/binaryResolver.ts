import * as path from 'node:path';

import { Effect } from 'effect';

import { hasExtension } from '@texra-ai/worldline/schemas';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  CommandDirs,
  executeOutsideProject,
  IS_WINDOWS,
  whichOnExtendedPath,
} from '@texra-ai/worldline/node';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import {
  LATEX_TOOL_ENTRIES,
  TEX_LIVE_SCRIPTS,
} from '@texra/shared/constants/latexToolchain';

/**
 * The catalog tools whose Windows builds ship under other names
 * (Ghostscript's `gswin64c`): searched under those, never as `<tool>.exe`.
 */
const WINDOWS_ALTERNATES: ReadonlyMap<string, readonly string[]> = new Map(
  Object.values(LATEX_TOOL_ENTRIES).flatMap(({ name, alternates }) =>
    alternates.length > 0 ? [[name, alternates] as const] : [],
  ),
);

/** A `kpsewhich` lookup over the ls-R database answers in milliseconds. */
const KPSEWHICH_TIMEOUT_MS = 3_000;

/** A command found on this machine, and how to launch it. */
export interface FoundCommand {
  /** The program to spawn: the tool itself, or `perl` for a Perl script. */
  readonly command: string;
  /** The arguments that come before the caller's own (the script's path). */
  readonly args: readonly string[];
  /** The absolute path the lookup found. */
  readonly resolvedPath: string;
}

function toolCandidates(tool: string): string[] {
  const candidates = [tool];
  if (!hasExtension(tool, '.pl')) candidates.push(`${tool}.pl`);
  if (IS_WINDOWS) {
    const alternates = WINDOWS_ALTERNATES.get(tool);
    if (alternates) {
      candidates.push(
        ...alternates,
        ...alternates.map((name) => `${name}.exe`),
      );
    } else if (!hasExtension(tool, '.exe')) {
      candidates.unshift(`${tool}.exe`);
    }
  }
  return candidates;
}

/**
 * How to launch `tool` found at `resolvedPath`. TeX Live scripts can be `.pl`
 * files, or extensionless scripts on Windows, so those run through Perl.
 */
const launched = (tool: string, resolvedPath: string): FoundCommand =>
  hasExtension(resolvedPath, '.pl') ||
  (IS_WINDOWS &&
    path.extname(resolvedPath) === '' &&
    TEX_LIVE_SCRIPTS.has(tool))
    ? { command: 'perl', args: [resolvedPath], resolvedPath }
    : { command: resolvedPath, args: [], resolvedPath };

/**
 * Find `tool` on this machine (the PATH, then the app's directories, then
 * the TeX database for a TeX Live script; an unsafe name is rejected) and
 * say how to launch it: a Perl script runs through `perl`. Null when the
 * tool is not there now: every call looks again, so a tool removed or
 * moved since the last lookup is not reported at its old path.
 */
export const findCommand = Effect.fn('findCommand')(function* (
  tool: string,
): Effect.fn.Return<FoundCommand | null, never, ChildProcessSpawner> {
  // A tool name that climbs out of the search directories is refused.
  if (path.normalize(tool).includes('..')) {
    yield* Effect.logWarning(`Unsafe tool name rejected: ${tool}`).pipe(
      withLogChannel('platformPaths'),
    );
    return null;
  }
  // The PATH a command runs on, the app's directories after it: what a
  // child started by this name runs.
  const appDirs = (yield* CommandDirs)();
  for (const name of toolCandidates(tool)) {
    const found = whichOnExtendedPath(name, appDirs);
    if (found) return launched(tool, found);
  }
  // A TeX Live script off PATH is found through the TeX database's scripts
  // tree; no other name (`lake`, `codex`, `gs`, a binary the setup
  // assistant asks about) reaches `kpsewhich`. A plain `kpsewhich <name>`
  // searches TEXINPUTS for a `.tex` file instead: it never finds a script,
  // and a recursive `//` entry there can walk a large tree for minutes.
  const script = path.basename(tool, '.pl');
  if (TEX_LIVE_SCRIPTS.has(script)) {
    const result = yield* executeOutsideProject(
      ['kpsewhich', '-format=texmfscripts', `${script}.pl`],
      {
        timeout: KPSEWHICH_TIMEOUT_MS,
        quiet: true,
      },
    );
    if (result.success && result.stdout) return launched(tool, result.stdout);
  }
  return null;
});
