// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, IgnoreFile, PathFilter, Predicate } from 'effect';

// Local imports - utils
import { relativeWithin } from '@utils/core/pathCore';
import { meansAbsent } from '@utils/files/fsEntryExists';
import { homeDirectory } from '@utils/system/platformPaths';

type GitignoreSource = {
  absolutePath: string;
  content: string;
};

/** A workspace's ignore policy: whether the file or directory at an
 *  absolute path is ignored, and the policy files it was read from. The
 *  matcher holds the workspace root its rules are written against, so a
 *  caller working in a subdirectory cannot test a path from the wrong base.
 *  Nothing outside the workspace is ignored. Rules match case on every
 *  platform, as git does with `core.ignorecase` off: on macOS and Windows,
 *  where git turns it on, `dist/` hides `dist` here and not `Dist`. */
export type GitignoreMatcher = {
  ignores: (absolutePath: string) => boolean;
  ignoreFiles: string[];
};

const EMPTY_GITIGNORE_MATCHER: GitignoreMatcher = {
  ignores: () => false,
  ignoreFiles: [],
};

/**
 * Read one policy file by its absolute path, through the process filesystem:
 * the policies live in two different roots (the workspace and the user's
 * home), and each path here is already absolute.
 */
const readGitignoreFile = Effect.fn('readGitignoreFile')(function* (
  absolutePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(absolutePath).pipe(
    Effect.map((content): GitignoreSource | null => ({
      absolutePath,
      content: content.replaceAll('\r\n', '\n'),
    })),
    // An absent policy file is the normal case; any other read failure is the
    // caller's to see.
    Effect.catchIf(meansAbsent, () => Effect.succeed(null)),
  );
});

/**
 * Build the ignore matcher for `workspaceRoot` from its ignore policy files.
 * The root is the caller's — the `WorkspaceFs` of the session the call works
 * on — rather than whichever roots the calling fiber carries, so a listing
 * and the policy that filters it name the same workspace. Read on every call:
 * a process serves several projects, and each call should see the policy as
 * it is on disk now.
 */
export const getGitignoreMatcher = Effect.fn('getGitignoreMatcher')(function* (
  workspaceRoot: string | undefined,
) {
  if (!workspaceRoot) {
    return EMPTY_GITIGNORE_MATCHER;
  }

  const home = yield* homeDirectory;
  const sources = (yield* Effect.all(
    [
      home
        ? readGitignoreFile(path.join(home, '.gitignore_global'))
        : Effect.succeed(null),
      readGitignoreFile(path.join(workspaceRoot, '.gitignore_global')),
      readGitignoreFile(path.join(workspaceRoot, '.gitignore')),
    ],
    // The three policies were read together and fail fast, as Promise.all did.
    { concurrency: 'unbounded' },
  )).filter(Predicate.isNotNull);

  if (sources.length === 0) {
    return EMPTY_GITIGNORE_MATCHER;
  }

  // Later files take precedence, as git reads them.
  const filter = sources
    .map((source) => IgnoreFile.gitignore(source.content))
    .reduce((rules, next) => PathFilter.concat(rules, next));

  return {
    ignores: (absolutePath: string): boolean => {
      const relativePath = relativeWithin(workspaceRoot, absolutePath);
      if (!relativePath) {
        return false;
      }
      // Asked as a file and as a directory, so a directory-only rule
      // (`dist/`) hides the directory itself. A file named `dist` is hidden
      // with it, where git would list it: telling the two apart takes a
      // stat of every match.
      return (
        PathFilter.excludes(filter, relativePath) ||
        PathFilter.excludes(filter, relativePath, { directory: true })
      );
    },
    ignoreFiles: sources.map((source) => source.absolutePath),
  };
});
