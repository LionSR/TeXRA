// The built-in tools as Claude Code names them: the tool names a plugin's
// hook matcher and a plugin agent's `tools` list use, and each call's input
// under Claude Code's field names. It sits beside the tools whose input
// fields it spells.

// Third-party imports
import { Predicate, Record as EffectRecord } from 'effect';

// Local imports
import { lineRangeOf } from '@shared/toolUse';

/** A tool input, field by field. */
type Fields = Readonly<Record<string, unknown>>;

/** A file path made absolute against the run's working directory; absent stays absent. */
type Absolute = (path: unknown) => unknown;

/** A harness tool's input both ways: `input` is what a hook sees; `back`
 *  reads a hook's rewrite as the harness tool's, keeping every issued field
 *  the hook never saw. */
interface Translation {
  readonly input: (input: Fields, abs: Absolute) => Fields;
  readonly back: (rewritten: Fields, issued: Fields) => Fields;
}

/** Fields renamed, harness name to counterpart name, `path` absolute. */
const renamed = (fields: Readonly<Record<string, string>>): Translation => ({
  input: (input, abs) =>
    EffectRecord.mapEntries(fields, (theirs, ours) => [
      theirs,
      ours === 'path' ? abs(input[ours]) : input[ours],
    ]),
  back: (rewritten, issued) => ({
    ...issued,
    ...EffectRecord.map(fields, (theirs) => rewritten[theirs]),
  }),
});

/** The translation of fields that keep their names. */
const same = (...keys: readonly string[]): Translation =>
  renamed(Object.fromEntries(keys.map((key) => [key, key])));

/**
 * The harness's tools that have a Claude Code counterpart, by harness name:
 * the name a plugin's matcher and `tool_name` see, and the call's input under
 * the field names and meanings the Claude Code hooks reference documents for
 * that tool, file paths absolute. A harness-only field (`literal`,
 * `max_results`) has no counterpart: it is not sent, and a rewrite keeps it.
 */
const CLAUDE_TOOLS: Readonly<
  Record<string, Translation & { readonly name: string }>
> = {
  bash: {
    name: 'Bash',
    ...same('command', 'description', 'timeout', 'run_in_background'),
  },
  read_file: {
    name: 'Read',
    input: (input, abs) => {
      const { start, end } = lineRangeOf(input.range);
      return {
        file_path: abs(input.path),
        offset: start,
        limit:
          start !== undefined && end !== undefined
            ? end - start + 1
            : undefined,
      };
    },
    back: ({ file_path, offset, limit }, issued) => {
      const start = typeof offset === 'number' ? offset : 1;
      return {
        ...issued,
        path: file_path,
        range:
          typeof limit === 'number'
            ? { start, end: start + limit - 1 }
            : typeof offset === 'number'
              ? { start, end: null }
              : null,
      };
    },
  },
  write_file: {
    name: 'Write',
    ...renamed({ path: 'file_path', content: 'content' }),
  },
  edit_file: {
    name: 'Edit',
    ...renamed({
      path: 'file_path',
      old_str: 'old_string',
      new_str: 'new_string',
      replace_all: 'replace_all',
    }),
  },
  glob: { name: 'Glob', ...same('pattern', 'path') },
  grep: {
    name: 'Grep',
    ...same(
      ...['pattern', 'glob', 'output_mode', '-A', '-B', '-C', '-n', '-i'],
      ...['type', 'head_limit', 'offset', 'multiline', 'path'],
    ),
  },
  web_fetch: { name: 'WebFetch', ...same('url') },
  web_search: { name: 'WebSearch', ...same('query') },
};

const HARNESS_TOOL_OF_CLAUDE_TOOL: ReadonlyMap<string, string> = new Map([
  ...Object.entries(CLAUDE_TOOLS).map(
    ([harness, { name }]) => [name, harness] as const,
  ),
  ['MultiEdit', 'edit_file'],
]);

/** The harness tool that does what one of Claude Code's tools does (a
 *  `MultiEdit` is an `edit_file`), for a plugin agent's `tools` list. A
 *  function, so the table itself never leaves this module to be changed. */
export const harnessToolOfClaudeTool = (name: string): string | undefined =>
  HARNESS_TOOL_OF_CLAUDE_TOOL.get(name);

/** The harness tools that have a Claude Code counterpart. */
export const CLAUDE_COUNTERPART_TOOLS: readonly string[] = Object.freeze(
  Object.keys(CLAUDE_TOOLS),
);

/**
 * A call as a Claude Code hook sees it: for a tool with a Claude Code
 * counterpart, that tool's name and its input translated (absent fields
 * dropped); any other tool, or an input that is not an object, keeps its
 * harness name and input unchanged. `fromHook` reads an input a hook
 * rewrote, in the shape the hook saw, as the harness tool's.
 */
export function claudeToolCall(
  name: string,
  input: unknown,
  abs: Absolute,
): {
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly fromHook: (rewritten: Fields) => Fields;
} {
  const tool = CLAUDE_TOOLS[name];
  // The hook saw the harness's own input, so its rewrite is one.
  if (tool === undefined || !Predicate.isObjectOrArray(input))
    return { toolName: name, toolInput: input, fromHook: (input) => input };
  // cast: an object, as checked above.
  const issued = input as Fields;
  return {
    toolName: tool.name,
    toolInput: EffectRecord.filter(
      tool.input(issued, abs),
      Predicate.isNotNullish,
    ),
    fromHook: (rewritten) => tool.back(rewritten, issued),
  };
}
