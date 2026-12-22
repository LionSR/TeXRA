// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, type FileSystem, type PlatformError } from 'effect';

// Local imports
import { asToolError, ToolError } from '@shared/schemas';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { pathToLocationIn } from '@common/storage/fileLocation';
import { canonicalizePath } from '@utils/files/canonicalPath';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { listedEntryGone, meansAbsent } from '@utils/files/fsEntryExists';
import {
  isPathWithin,
  relativeWithin,
  toPosixPath,
} from '@utils/core/pathCore';

/** A tool path resolved against the call's root: its absolute spelling, the
 *  path filesystem calls take, and the POSIX root-relative form a tool shows
 *  for it. */
export interface ToolPathResolution {
  readonly absolute: string;
  /**
   * The path to pass to filesystem operations.
   * Absolute when operating outside the workspace (e.g. a worktree),
   * workspace-relative otherwise.
   */
  readonly fsPath: string;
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
  relativePath: string,
): ToolPathResolution {
  const relative = relativePath || '.';
  return {
    absolute,
    fsPath: call.cwd === call.roots.workspace ? relative : absolute,
    display: toPosixPath(relative),
  };
}

/**
 * Resolve a tool path, relative or absolute, against the call's working
 * directory when the run has one and its workspace folder otherwise. A path
 * outside that root resolves to itself: a call reaches any file the process
 * can. With no folder open and no working directory, only an absolute path
 * can resolve.
 *
 * `fsPath` is workspace-relative when the call works in its workspace folder,
 * so the confined `WorkspaceFs` view answers it, and absolute when it works
 * in another directory or the path lies outside that root.
 */
export const resolveToolPath = Effect.fn('resolveToolPath')(function* (
  call: ToolPathCall,
  targetPath?: string,
): Effect.fn.Return<ToolPathResolution, ToolError> {
  // A path a model typed: the space around it is not part of the name.
  const trimmed = targetPath?.trim();
  return yield* resolveExactPath(
    call,
    !trimmed || trimmed === '.' ? '' : trimmed,
  );
});

/** Resolve `input` as it is spelled; `''` is the root itself. */
const resolveExactPath = (
  call: ToolPathCall,
  input: string,
): Effect.Effect<ToolPathResolution, ToolError> =>
  Effect.try({
    try: (): ToolPathResolution => {
      const root = call.cwd;
      // An outside path displays as the full absolute path, so it never
      // reads as a workspace one, even when basenames collide. Already
      // forward-slashed; `toPosixPath` would drop the leading `/`.
      const outside = (absolute: string): ToolPathResolution => ({
        absolute,
        fsPath: absolute,
        display: normalizeFilePath(absolute),
      });
      // With no root an absolute path is an outside one and a relative one
      // throws.
      const resolved = pathToLocationIn(root, input);
      if (!root || resolved.kind === 'external')
        return outside(resolved.absolutePath);
      // A symlink inside the root (`ln -s .. up`) makes `up/x` name a file
      // outside it, which the confined workspace view would refuse: such a
      // path is an outside one at its real location.
      const physical = canonicalizePath(resolved.absolutePath);
      if (
        resolved.absolutePath !== root &&
        !isPathWithin(canonicalizePath(root), physical)
      )
        return outside(physical);
      return inRoot(call, resolved.absolutePath, resolved.relativePath);
    },
    catch: asToolError,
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
      physicalRoot ??= yield* Effect.try({
        try: () => canonicalizePath(root),
        catch: asToolError,
      });
      if (physical === path.join(physicalRoot, relative))
        return inRoot(call, absolute, relative);
    }
    return yield* resolveExactPath(call, absolute);
  });
}
