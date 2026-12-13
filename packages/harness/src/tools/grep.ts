// Third-party imports
import { Effect, FileSystem, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - tools
import {
  ToolError,
  type ToolResult,
  NonNegativeIntSchema,
} from '@shared/schemas';
import { resolveToolPath, type ToolPathCall } from '@tools/pathResolution';
import { getGitignoreMatcher } from '@tools/gitignore';
import { executed } from '@tools/core/result';
import { executeCommand, MAX_OUTPUT_CHARS } from '@utils/system/execUtils';
import { withLogChannel } from '@logger/effectLog';
import { formatCount, formatResultCount } from '@utils/text/stringUtils';

// Local file imports
import { defineTool } from './core/definition';
import { nullishWithDefault, optionalInput } from './core/inputSchema';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const OUTPUT_MODES = ['content', 'files_with_matches', 'count'] as const;

type OutputMode = (typeof OUTPUT_MODES)[number];

const GrepInputSchema = Schema.Struct({
  pattern: Schema.NonEmptyString.annotate({
    description: 'Regex pattern.',
  }),
  path: optionalInput(
    Schema.String,
    'File or directory to search. Defaults to the run’s working directory.',
  ),
  glob: optionalInput(
    Schema.String,
    'Glob filter for file names (e.g. "*.md").',
  ),
  output_mode: nullishWithDefault(
    Schema.Literals(OUTPUT_MODES),
    'content',
    'Choose "content" for matching lines, "files_with_matches" for paths or "count" for totals.',
  ),
  '-B': optionalInput(
    NonNegativeIntSchema,
    'Lines of context BEFORE each match (only with output_mode "content").',
  ),
  '-A': optionalInput(
    NonNegativeIntSchema,
    'Lines of context AFTER each match (only with output_mode "content").',
  ),
  '-C': optionalInput(
    NonNegativeIntSchema,
    'Lines of context before AND after each match.',
  ),
  '-n': optionalInput(Schema.Boolean, 'Show line numbers.'),
  '-i': optionalInput(Schema.Boolean, 'Case-insensitive search.'),
  type: optionalInput(
    Schema.String,
    'Ripgrep file type filter (e.g. "md", "py").',
  ),
  offset: nullishWithDefault(
    NonNegativeIntSchema,
    0,
    'Skip first N output lines.',
  ),
  head_limit: optionalInput(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    'Limit to first N output lines.',
  ),
  multiline: optionalInput(
    Schema.Boolean,
    'Enable multiline matching (pattern can span lines).',
  ),
  literal: optionalInput(
    Schema.Boolean,
    'Match the pattern as a literal string instead of a regex.',
  ),
});

type GrepInput = typeof GrepInputSchema.Type;

const CHANNEL = 'GrepTool';

function buildArguments(input: GrepInput): string[] {
  const outputMode: OutputMode = input.output_mode;
  // With one file to search ripgrep prints no path, so a line would begin
  // with the file's own text: its indentation is then lost where the output
  // is trimmed, and a blank context line where empty lines are dropped.
  const args: string[] = ['--color=never', '--with-filename'];

  switch (outputMode) {
    case 'files_with_matches':
      args.push('--files-with-matches');
      break;
    case 'count':
      args.push('--count');
      break;
  }

  if (input.glob) args.push('--glob', input.glob);
  if (input.type) args.push('--type', input.type);
  if (input['-i']) args.push('-i');
  if (input.literal) args.push('--fixed-strings');
  if (input.multiline) args.push('--multiline', '--multiline-dotall');

  if (outputMode === 'content') {
    if (input['-n']) args.push('-n');
    for (const flag of ['-A', '-B', '-C'] as const) {
      const value = input[flag];

      if (value != null) args.push(flag, String(value));
    }
  }

  return args;
}

/**
 * What one line of ripgrep's output is, which is what the tool counts and
 * pages over: a file in the two listing modes, and in `content` a matching
 * line unless context lines or a match spanning lines are printed with it.
 */
function countedUnit(input: GrepInput): string {
  if (input.output_mode !== 'content') return 'file';

  const context =
    (input['-A'] ?? 0) + (input['-B'] ?? 0) + (input['-C'] ?? 0) > 0;

  return context || input.multiline ? 'line' : 'matching line';
}

const runGrep = Effect.fn('GrepTool.execute')(function* (
  call: ToolPathCall,
  input: GrepInput,
): Effect.fn.Return<
  ToolResult,
  Error,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const path = yield* resolveToolPath(call, input.path ?? undefined);
  const { display } = path;
  const gitignore = yield* getGitignoreMatcher(call.roots.workspace);
  const args = buildArguments(input);
  // The policy glob applies, from the same base: ripgrep reads an ignore
  // file's rules against its own working directory, so under the workspace
  // it runs from the workspace root, whatever directory the call works in.
  const policy = gitignore.filesFor(path.absolute);
  const ignoreArgs = (policy?.ignoreFiles ?? []).flatMap((ignoreFile) => [
    '--ignore-file',
    ignoreFile,
  ]);

  // `--` ends rg option parsing so the LLM-controlled pattern can't be read as
  // a flag — e.g. `--pre=<cmd>` would run <cmd> as a preprocessor on every
  // searched file (code execution via this non-approval-gated tool). Our own
  // flags in args/ignoreArgs precede it and are unaffected; a leading-dash
  // literal pattern (e.g. "-foo") now searches correctly instead of erroring.
  const command = [
    'rg',
    ...args,
    ...ignoreArgs,
    '--',
    input.pattern,
    path.fsPath,
  ];

  // `executeCommand` reports how the command ended in its result (`end`: an
  // exit, a timeout, the output limit, or no exit) and never fails, so the
  // spawn has no error channel of its own. The region is interruptible, and
  // interrupting the tool tears the `rg` process down instead of abandoning
  // it — parallel batches must be able to stop large-repo searches.
  const result = yield* executeCommand(command, {
    // A call with a working directory searches an absolute path, so the
    // paths ripgrep prints are the same from either directory.
    cwd: policy?.root ?? call.cwd,
  });

  if (result.end._tag === 'LimitExceeded') {
    return yield* new ToolError(
      `Search output exceeded the ${formatCount(MAX_OUTPUT_CHARS)}-character retained-output ceiling.\n` +
        `Narrow the search path or pattern, or use glob/type filters. ` +
        `Pagination with offset/head_limit does not avoid draining the total ripgrep output.`,
    );
  }

  if (result.end._tag === 'NotStarted') {
    return yield* new ToolError(
      `ripgrep could not start: ${result.stderr}.\n` +
        `Check that rg is installed and the search path exists.`,
    );
  }
  if (result.end._tag !== 'Exited') {
    return yield* new ToolError(`ripgrep did not finish: ${result.stderr}`);
  }
  // ripgrep exit codes: 0 = matches found, 1 = no matches, 2 = error.
  const exitCode = result.end.code;
  if (exitCode >= 2) {
    return yield* new ToolError(
      `Regex error: ${result.stderr || `exit code ${exitCode}`}.\n` +
        `To fix, either:\n` +
        `- Escape special regex characters in the pattern (e.g. \\., \\(, \\{)\n` +
        `- Set literal: true for exact string matching: { "literal": true }`,
    );
  }

  // Filter empty lines consistently for counting and pagination
  const allLines = result.stdout.split(/\r?\n/).filter(Boolean);
  const totalCount = allLines.length;

  if (totalCount === 0) {
    return executed(
      `No matches found for "${input.pattern}" in ${display}. ` +
        `Try a broader pattern, { "-i": true } for case-insensitive, or search a wider directory.`,
      `No matches for "${input.pattern}" in ${display}`,
    );
  }

  // Apply pagination to filtered lines for consistent offset calculation
  const offset = input.offset;
  const limit = input.head_limit;
  const end = limit ? offset + limit : undefined;
  const paginatedLines = allLines.slice(offset, end);
  const returnedCount = paginatedLines.length;

  const unit = countedUnit(input);
  const summary = `Found ${returnedCount} of ${formatResultCount(totalCount, unit)} for "${input.pattern}" in ${display}`;
  const hasMore = offset + returnedCount < totalCount;
  const output = hasMore
    ? `${paginatedLines.join('\n')}\n\n[Showing ${returnedCount} of ${formatResultCount(totalCount, unit)}. Use offset=${offset + returnedCount} to see more.]`
    : paginatedLines.join('\n');

  return executed(output, summary);
});

export const GrepTool = defineTool({
  name: 'grep',
  replay: 'safe',
  lane: 'parallel',
  description:
    'Search file contents with a regex pattern, or set literal to true for an exact string. For surrounding lines, use -C with output_mode "content".',
  schema: GrepInputSchema,
  execute: Effect.fn('GrepTool.call')(function* (input: GrepInput) {
    return yield* runGrep((yield* ToolContext).env, input);
  }, withLogChannel(CHANNEL)),
});
