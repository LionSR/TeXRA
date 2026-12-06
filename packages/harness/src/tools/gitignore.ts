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

/** A workspace's ignore policy: how to list a pattern under a directory
 *  without what the policy hides, and the policy files it was read from. The
 *  matcher holds the workspace root its rules are written against, so a
 *  caller working in a subdirectory cannot apply them from the wrong base.
 *  Nothing outside the workspace is ignored. Rules match case on every
 *  platform, as git does with `core.ignorecase` off: on macOS and Windows,
 *  where git turns it on, `dist/` hides `dist` here and not `Dist`. */
export type GitignoreMatcher = {
  /**
   * What `FileSystem.glob` takes to list `pattern` under the absolute
   * `directory`: the filter and the root it is written against. Inside the
   * workspace that root is the workspace, so the walk never enters a
   * directory the policy hides. Wildcards match names that start with `.`.
   * Throws for a pattern that is absolute or has a `..` segment.
   */
  select: (
    directory: string,
    pattern: string,
  ) => { filter: PathFilter.PathFilter; root: string };
  /**
   * The policy for a tool that reads ignore files itself (ripgrep), asked
   * about the absolute `target`: the files, and the workspace root their
   * rules are written against, which is the directory such a tool must run
   * in. Undefined outside the workspace, and when there is no policy file.
   */
  filesFor: (
    target: string,
  ) => { ignoreFiles: readonly string[]; root: string } | undefined;
};

const selectUnder = (pattern: string, scope: string): PathFilter.PathFilter =>
  PathFilter.select([PathFilter.include(pattern, { dot: true, scope })]);

const EMPTY_GITIGNORE_MATCHER: GitignoreMatcher = {
  select: (directory, pattern) => ({
    filter: selectUnder(pattern, ''),
    root: directory,
  }),
  filesFor: () => undefined,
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
  const rules = sources
    .map((source) => IgnoreFile.gitignore(source.content))
    .reduce((earlier, next) => PathFilter.concat(earlier, next));

  return {
    select: (directory, pattern) => {
      const scope = relativeWithin(workspaceRoot, directory);
      return scope === undefined
        ? EMPTY_GITIGNORE_MATCHER.select(directory, pattern)
        : {
            filter: PathFilter.restrict(selectUnder(pattern, scope), rules),
            root: workspaceRoot,
          };
    },
    filesFor: (target) =>
      relativeWithin(workspaceRoot, target) === undefined
        ? undefined
        : {
            ignoreFiles: sources.map((source) => source.absolutePath),
            root: workspaceRoot,
          },
  };
});
