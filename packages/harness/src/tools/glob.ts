// Node imports
import * as nodePath from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option, Predicate, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports
import { ToolError, ToolResult } from '@shared/schemas';
import { resolveToolPath } from '@tools/pathResolution';
import { getGitignoreMatcher } from '@tools/gitignore';
import { executed } from '@tools/core/result';
import { listedEntryGone } from '@utils/files/fsEntryExists';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { formatResultCount } from '@utils/text/stringUtils';

// Local file imports
import { defineTool } from './core/definition';
import { optionalInput } from './core/inputSchema';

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
  const gitignore = yield* getGitignoreMatcher(call.roots.workspace);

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
  const selection = yield* Effect.try({
    try: () => gitignore.select(path.absolute, input.pattern),
    catch: () =>
      new ToolError(
        `Glob pattern must stay under the search directory: "${input.pattern}". ` +
          `Put an outside base in "path" instead (for example path ".." with pattern "**/*.md"); that path is still checked against the allowed roots.`,
      ),
  });
  // Interrupted with the call, so an abandoned walk stops.
  const matches = yield* fs
    .glob(selection.filter, { root: selection.root })
    .pipe(
      Effect.mapError(
        (err) => new ToolError(`Glob failed under ${display}: ${err.message}`),
      ),
    );

  const statMatch = Effect.fn('GlobTool.statMatch')(function* (match: string) {
    const resolved = yield* resolveToolPath(
      call,
      nodePath.join(selection.root, match),
    ).pipe(
      Effect.mapError(
        (err) =>
          new ToolError(
            `Match resolved outside the working directory: ${match} (${toErrorMessage(err)})`,
          ),
      ),
    );

    // `display` keeps the leading `/` of a match outside the workspace.
    const relativePath = resolved.display;
    return yield* fs.stat(resolved.absolute).pipe(
      Effect.map((stat): GlobMatchInfo | null => ({
        relativePath,
        mtime: Option.match(stat.mtime, {
          onNone: () => 0,
          onSome: (modified) => modified.getTime(),
        }),
      })),
      Effect.catchIf(listedEntryGone, () => Effect.succeed(null)),
    );
  });

  // Process matches in parallel for better performance
  const results = yield* Effect.forEach(matches, statMatch, {
    concurrency: 'unbounded',
  });
  const lines = results
    .filter(Predicate.isNotNull)
    .toSorted((a, b) => {
      if (b.mtime !== a.mtime) {
        return b.mtime - a.mtime;
      }
      return a.relativePath.localeCompare(b.relativePath);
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
  replay: 'safe',
  lane: 'parallel',
  description:
    'Find files matching glob patterns (e.g., "**/*.md", "src/**/*.ts"). Returns paths sorted by modification time.',
  schema: GlobInputSchema,
  execute: runGlob,
});
