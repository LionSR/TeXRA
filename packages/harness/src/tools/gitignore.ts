// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, IgnoreFile, PathFilter, Predicate } from 'effect';

// Local imports - utils
import { relativeWithin } from '@utils/core/pathCore';
import { meansAbsent } from '@utils/files/fsEntryExists';
import { homeDirectory } from '@utils/system/platformPaths';

/**
 * Read the current ignore policy for one search. The root comes from the
 * calling session, not the ambient filesystem. An unreadable policy fails
 * the call even for ripgrep, which reads the files again itself.
 *
 * The rules apply only inside the workspace. Both tools interpret them
 * from the same directory, even when the search starts in a subdirectory.
 * Globs match dot files and distinguish case on every platform.
 */
export const getGitignoreMatcher = Effect.fn('getGitignoreMatcher')(function* (
  workspaceRoot: string | undefined,
  target: string,
) {
  let sources: { absolutePath: string; content: string }[] = [];
  if (workspaceRoot) {
    const home = yield* homeDirectory;
    const fs = yield* FileSystem.FileSystem;
    const files = [
      ...(home ? [path.join(home, '.gitignore_global')] : []),
      path.join(workspaceRoot, '.gitignore_global'),
      path.join(workspaceRoot, '.gitignore'),
    ];
    const read = yield* Effect.forEach(
      files,
      (absolutePath) =>
        fs.readFileString(absolutePath).pipe(
          Effect.map((content) => ({ absolutePath, content })),
          Effect.catchIf(meansAbsent, () => Effect.succeed(null)),
        ),
      { concurrency: 'unbounded' },
    );
    sources = read.filter(Predicate.isNotNull);
  }

  const scope =
    workspaceRoot && sources.length > 0
      ? relativeWithin(workspaceRoot, target)
      : undefined;
  return {
    root: scope === undefined ? undefined : workspaceRoot,
    ignoreFiles:
      scope === undefined ? [] : sources.map((source) => source.absolutePath),
    select: (pattern: string) => {
      const filter = PathFilter.select([
        PathFilter.include(pattern, { dot: true, scope: scope ?? '' }),
      ]);
      if (scope === undefined) return filter;

      // Only a glob walk needs compiled rules. Later files take precedence.
      const rules = sources
        .map((source) =>
          IgnoreFile.gitignore(source.content.replaceAll('\r\n', '\n')),
        )
        .reduce((earlier, next) => PathFilter.concat(earlier, next));
      return PathFilter.restrict(filter, rules);
    },
  };
});
