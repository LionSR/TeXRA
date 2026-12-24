// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, type PlatformError } from 'effect';

// Local imports
import { asToolError, ToolError } from '@shared/schemas';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { pathToLocationIn } from '@common/storage/fileLocation';
import { canonicalPathIn } from '@utils/files/canonicalPath';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { listedEntryGone, meansAbsent } from '@utils/files/fsEntryExists';
import {
  isPathWithin,
  relativeWithin,
  toPosixPath,
} from '@utils/core/pathCore';

/** A tool path resolved against the call's root. */
export interface ToolPathResolution {
  /** The path every filesystem call takes. */
  readonly absolute: string;
  /** The real path behind `absolute` when it was resolved. A write that
   *  waited for a person checks it again: a link put in the way meanwhile
   *  would lead the write elsewhere. */
  readonly real: string;
  /** The path as the run's children and commands are given it: relative to
   *  the workspace folder while the call works there, absolute otherwise. */
  readonly named: string;
  /** The POSIX root-relative form a tool shows, absolute outside the root. */
  readonly display: string;
}

/**
 * The call fields a tool path resolves against: the session's workspace
 * folder and the directory the call works in. A tool's `ToolContext.env`
 * satisfies it structurally.
 */
export interface ToolPathCall {
  readonly roots: { readonly workspace: string | undefined };
  readonly cwd: string | undefined;
}

/** Why the file a tool shows as `display` could not be read, in the wording
 *  the tools that read or attach a file share. */
export const fileReadFailure =
  (display: string) =>
  (error: PlatformError.PlatformError): ToolError =>
    new ToolError(
      meansAbsent(error)
        ? `File not found: ${display}`
        : `Cannot read ${display}: ${toErrorMessage(error)}`,
      { cause: error },
    );

function inRoot(
  call: ToolPathCall,
  absolute: string,
  real: string,
  relativePath: string,
): ToolPathResolution {
  const relative = relativePath || '.';
  return {
    absolute,
    real,
    named: call.cwd === call.roots.workspace ? relative : absolute,
    display: toPosixPath(relative),
  };
}

/**
 * Resolve a tool path, relative or absolute, against the call's working
 * directory when the run has one and its workspace folder otherwise. A path
 * outside that root resolves to itself: a call reaches any file the process
 * can. With no folder open and no working directory, only an absolute path
 * can resolve.
 */
export const resolveToolPath = Effect.fn('resolveToolPath')(function* (
  call: ToolPathCall,
  targetPath?: string,
): Effect.fn.Return<ToolPathResolution, ToolError, FileSystem.FileSystem> {
  // A path a model typed: the space around it is not part of the name.
  const trimmed = targetPath?.trim();
  return yield* resolveExactPath(
    call,
    !trimmed || trimmed === '.' ? '' : trimmed,
  );
});

/** Resolve `input` as it is spelled; `''` is the root itself. */
const resolveExactPath = Effect.fnUntraced(function* (
  call: ToolPathCall,
  input: string,
): Effect.fn.Return<ToolPathResolution, ToolError, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const realOf = (target: string) =>
    Effect.mapError(canonicalPathIn(fs, target), asToolError);
  const root = call.cwd;
  // An outside path displays as the full absolute path, so it never reads as
  // a workspace one, even when basenames collide. Already forward-slashed;
  // `toPosixPath` would drop the leading `/`.
  const outside = (absolute: string, real: string): ToolPathResolution => ({
    absolute,
    real,
    named: absolute,
    display: normalizeFilePath(absolute),
  });
  // With no root an absolute path is an outside one and a relative one
  // throws.
  const resolved = yield* Effect.try({
    try: () => pathToLocationIn(root, input),
    catch: asToolError,
  });
  const physical = yield* realOf(resolved.absolutePath);
  if (!root || resolved.kind === 'external')
    return outside(resolved.absolutePath, physical);
  // A symlink inside the root (`ln -s .. up`) makes `up/x` name a file
  // outside it: such a path is an outside one at its real location.
  if (
    resolved.absolutePath !== root &&
    !isPathWithin(yield* realOf(root), physical)
  )
    return outside(physical, physical);
  return inRoot(call, resolved.absolutePath, physical, resolved.relativePath);
});

/**
 * Resolve the absolute entries of one walk. Check each entry's physical
 * path in the filesystem pool, keeping only the root for this walk. When
 * the spelling differs (links, mapped drives) or the entry has disappeared,
 * use the ordinary resolver, including its handling of dangling links.
 */
export function listedToolPaths(call: ToolPathCall, fs: FileSystem.FileSystem) {
  const root = call.cwd;
  let physicalRoot: string | undefined;
  // An entry is a name the directory holds, so nothing is trimmed from it:
  // `notes.md ` and `notes.md` are two files.
  return Effect.fnUntraced(function* (absolute: string) {
    const relative = root && relativeWithin(root, absolute);
    // A literal backslash in a POSIX name must never turn into a separator.
    if (
      root &&
      relative !== undefined &&
      path.join(root, relative) === absolute
    ) {
      const physical = yield* fs.realPath(absolute).pipe(
        Effect.catchIf(listedEntryGone, () => Effect.undefined),
        Effect.mapError(asToolError),
      );
      physicalRoot ??= yield* Effect.mapError(
        canonicalPathIn(fs, root),
        asToolError,
      );
      if (physical === path.join(physicalRoot, relative))
        return inRoot(call, absolute, physical, relative);
    }
    return yield* resolveExactPath(call, absolute);
  });
}
