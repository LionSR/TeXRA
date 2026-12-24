// Node imports
import * as nodePath from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option, Order, Predicate, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports
import { ToolError, ToolResult } from '@shared/schemas';
import { listedToolPaths, resolveToolPath } from '@tools/pathResolution';
import { getGitignoreMatcher } from '@builtins/gitignore';
import { executed } from '@tools/core/result';
import { listedEntryGone } from '@utils/files/fsEntryExists';
import { formatResultCount } from '@utils/text/stringUtils';

// Local file imports
import { defineTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';

const GlobInputSchema = Schema.Struct({
  pattern: Schema.NonEmptyString.annotate({
    description:
      'Glob pattern under the search directory, such as "**/*.md" or "src/**/*.{ts,tsx}". Case-sensitive. Use braces for alternatives, not extended glob groups.',
  }),
  path: optionalInput(
    Schema.String,
    'Directory to search. Defaults to the run’s working directory.',
  ),
});

type GlobInput = typeof GlobInputSchema.Type;

interface GlobMatchInfo {
  relativePath: string;
  mtime: number;
}

/** An extglob group (`@(a|b)`, `!(a)`, `+(a)`, `*(a|b)`, `?(a|b)`). A `*(`
 *  or `?(` without an alternative is a wildcard before a parenthesis in a
 *  file name, such as `report*(1).pdf`. */
const EXTGLOB = /[@!+]\(|[*?]\([^)/]*\|/;
/** An escaped character or a bracket class: one character of a name, in
 *  which a `(` is only itself. */
const LITERAL_TEXT = /\\.|\[[^\]/]+\]/g;

const runGlob = Effect.fn('GlobTool.execute')(function* (
  input: GlobInput,
): Effect.fn.Return<ToolResult, Error, ToolContext | FileSystem.FileSystem> {
  const call = (yield* ToolContext).env;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* resolveToolPath(call, input.path ?? undefined);
  const { display } = path;
  const gitignore = yield* getGitignoreMatcher(
    call.roots.workspace,
    path.absolute,
  );

  // Refused, not matched: these would be read as literal text and find
  // nothing.
  if (EXTGLOB.test(input.pattern.replaceAll(LITERAL_TEXT, 'x'))) {
    return yield* new ToolError(
      `Glob pattern uses an extended group, which is not supported: "${input.pattern}". ` +
        `Write alternatives with braces, such as "**/*.{json,yaml}" or "{src,test}/**/*.ts".`,
    );
  }
  // Refused before the walk: an absolute or `..` pattern, in any brace
  // alternative, would walk outside the search directory (the whole disk,
  // for `/**`).
  const filter = yield* Effect.try({
    try: () => gitignore.select(input.pattern),
    catch: () =>
      new ToolError(
        `Glob pattern must stay under the search directory: "${input.pattern}". ` +
          `Put an outside base in "path" instead (for example path ".." with pattern "**/*.md").`,
      ),
  });
  const root = gitignore.root ?? path.absolute;
  const matches = yield* fs
    .glob(filter, { root })
    .pipe(
      Effect.mapError(
        (err) => new ToolError(`Glob failed under ${display}: ${err.message}`),
      ),
    );

  const resolveMatch = listedToolPaths(call, fs);
  const statMatch = Effect.fnUntraced(function* (match: string) {
    const found = nodePath.join(root, match);
    // As `grep` searches: version control's own `.git` only when `path` is in it.
    if (
      nodePath
        .relative(path.absolute, found)
        .split(nodePath.sep)
        .includes('.git')
    )
      return null;
    const resolved = yield* resolveMatch(found);

    // `display` keeps the leading `/` of a match outside the workspace.
    const relativePath = resolved.display;
    return yield* fs.stat(resolved.absolute).pipe(
      Effect.map((stat): GlobMatchInfo | null =>
        stat.type === 'Directory'
          ? null
          : {
              relativePath,
              mtime: Option.getOrUndefined(stat.mtime)?.getTime() ?? 0,
            },
      ),
      Effect.catchIf(listedEntryGone, () => Effect.succeed(null)),
    );
  });

  // Bound in-flight metadata reads even on a project-wide wildcard.
  const results = yield* Effect.forEach(matches, statMatch, {
    concurrency: 32,
  });
  const lines = results
    .filter(Predicate.isNotNull)
    .toSorted((a, b) => {
      if (b.mtime !== a.mtime) {
        return b.mtime - a.mtime;
      }
      return Order.String(a.relativePath, b.relativePath);
    })
    .map((item) => item.relativePath);
  const count = lines.length;
  const header = `Found ${formatResultCount(count, 'file')} matching "${input.pattern}" under ${display}`;
  return executed(
    `${header}\n${count === 0 ? '(no matches)' : lines.join('\n')}`,
    `Found ${formatResultCount(count, 'file')} for "${input.pattern}" in ${display}`,
  );
});

export const GlobTool = defineTool({
  name: 'glob',
  lane: 'parallel',
  description:
    'Find files matching glob patterns (e.g., "**/*.md", "src/**/*.ts"). Returns paths sorted by modification time.',
  schema: GlobInputSchema,
  execute: runGlob,
});
