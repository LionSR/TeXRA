import { Effect, Result, Schema, Scope, Struct } from 'effect';

import {
  ToolContext,
  type ToolContextShape,
} from '@texra-ai/worldline/plugins';
import {
  resolveToolPath,
  executed,
  nullishWithDefault,
  ToolError,
  defineTool,
  type ToolAnswer,
  type ToolResult,
} from '@texra-ai/worldline/plugins';
import {
  collapseWhitespace,
  formatResultCount,
  OneBasedLineSchema,
} from '@texra-ai/worldline/schemas';
import {
  countBySeverity,
  formatCounts,
  withMessageList,
} from '@texra/tools/diagnosticFormatting';
import {
  LEAN_INSPECTIONS,
  type LeanFailed,
  LEAN_PROJECT_COMMANDS,
  extractHoverText,
  type LeanInspection,
  type LeanInspectionReply,
  type LeanProjectCommand,
} from './leanTypes';
import { LeanLanguageServices } from './leanLanguageServices';

const PROJECT_COMMAND_NAMES: LeanProjectCommand[] = Struct.keys(
  LEAN_PROJECT_COMMANDS,
);

/** Project commands bucketed by their declared group, in declaration order. */
const PROJECT_COMMAND_GROUPS = Map.groupBy(
  Object.entries(LEAN_PROJECT_COMMANDS),
  ([, spec]) => spec.group,
);

const PROJECT_COMMAND_PROSE = [...PROJECT_COMMAND_GROUPS]
  .map(
    ([group, entries]) =>
      `${group} commands:\n${entries.map(([name, { description }]) => `- "${name}": ${description}`).join('\n')}`,
  )
  .join('\n\n');

const PROJECT_COMMAND_GROUP_INDEX = [...PROJECT_COMMAND_GROUPS]
  .map(([group, entries]) => `${group}: ${entries.map(([n]) => n).join(', ')}`)
  .join('\n');

const LeanDiagnosticsInputSchema = Schema.Struct({
  /** Command: list for full messages, count for summary */
  command: nullishWithDefault(
    Schema.Literals(['list', 'count']),
    'list',
    'Use "list" (default) for full messages or "count" for summary counts only.',
  ),
  file: Schema.String.annotate({ description: 'Path to the .lean file' }),
});

type LeanDiagnosticsInput = typeof LeanDiagnosticsInputSchema.Type;

const LeanFileInputSchema = Schema.Struct({
  file: Schema.String.annotate({ description: 'Path to the .lean file' }),
});

type LeanFileInput = typeof LeanFileInputSchema.Type;

const LeanProjectInputSchema = Schema.Struct({
  /** Command to execute */
  command: Schema.Literals(PROJECT_COMMAND_NAMES).annotate({
    description: `Global command to execute:\n${PROJECT_COMMAND_GROUP_INDEX}`,
  }),
});

type LeanProjectInput = typeof LeanProjectInputSchema.Type;

const INSPECTIONS: LeanInspection[] = Struct.keys(LEAN_INSPECTIONS);

const LeanInspectInputSchema = Schema.Struct({
  /** What to inspect: goal, term_goal, or hover */
  type: Schema.Literals(INSPECTIONS).annotate({
    description:
      'Information to inspect. Use "goal" for tactic proof state, "term_goal" for expected type in term mode, or "hover" for type and docs.',
  }),
  file: Schema.String.annotate({ description: 'Path to the .lean file' }),
  /** 1-indexed line number */
  line: OneBasedLineSchema.annotate({
    description: 'Line number (1-indexed)',
  }),
  /** 1-indexed column number */
  column: nullishWithDefault(
    OneBasedLineSchema,
    1,
    'Column number (1-indexed, default: 1)',
  ),
});

type LeanInspectInput = typeof LeanInspectInputSchema.Type;

/** What Lean reports on a declaration that a `sorry` stands in for. */
const SORRY = "declaration uses 'sorry'";

/**
 * The axioms `source` declares with the `axiom` command, each as its name
 * and statement on one line (the declaration up to the next line that
 * starts a command), in order, so an axiom whose statement changed reads as
 * a different one: a scan of the text outside comments and string literals, since
 * Lean's server reports nothing about axioms on its own (only a
 * `#print axioms <name>` command in the file does, one declaration at a
 * time). So it sees neither an axiom a macro expands to, nor one declared
 * in a file this one imports, nor a proof that leans on the compiler
 * (`native_decide`) rather than on a declared axiom. An `axiom` inside a
 * syntax quotation counts as one: a macro that writes axioms is as much a
 * way around a proof as an axiom is, so the scan errs towards naming it.
 */
function declaredAxioms(source: string): string[] {
  let code = '';
  for (let at = 0; at < source.length;) {
    const raw =
      source[at] === 'r' ? /^r(#*)"/.exec(source.slice(at, at + 16)) : null;
    if (source.startsWith('--', at)) {
      const end = source.indexOf('\n', at);
      at = end === -1 ? source.length : end;
    } else if (source.startsWith('/-', at)) {
      // Block comments nest.
      let depth = 1;
      at += 2;
      while (at < source.length && depth > 0) {
        const opens = source.startsWith('/-', at);
        const closes = source.startsWith('-/', at);
        if (opens) depth += 1;
        if (closes) depth -= 1;
        at += opens || closes ? 2 : 1;
      }
      code += ' ';
    } else if (
      raw !== null &&
      !/[\p{L}\p{N}_.'!?]/u.test(source[at - 1] ?? '')
    ) {
      // A raw string ends at its quote and as many `#` as opened it, and
      // has no escapes.
      const close = `"${raw[1]}`;
      const end = source.indexOf(close, at + raw[0].length);
      at = end === -1 ? source.length : end + close.length;
      code += ' ';
    } else if (source[at] === '"') {
      at += 1;
      while (at < source.length && source[at] !== '"')
        at += source[at] === '\\' ? 2 : 1;
      at += 1;
      code += ' ';
    } else if (source.startsWith(`'"'`, at)) {
      // The character literal of a double quote opens no string.
      at += 3;
    } else if (source.startsWith(`'\\`, at)) {
      // Nor does an escaped one (`'\"'`): skip to the literal's end.
      const end = source.indexOf("'", at + 3);
      at = end === -1 ? source.length : end + 1;
    } else {
      code += source[at];
      at += 1;
    }
  }
  return [
    ...code.matchAll(
      /(?<![\p{L}\p{N}_.«'!?])axiom\s+(\S[^\n]*(?:\n[ \t]+[^\n]*)*)/gu,
    ),
  ].flatMap(([, declared]) =>
    declared === undefined ? [] : collapseWhitespace(declared),
  );
}

const NO_DIAGNOSTICS_HELP = `No errors, warnings, or hints for this file.

If you expected errors:
1. Import/dependency errors may not surface as diagnostics: check imports manually
2. Make sure the file is saved
3. Try \`lean_file\` on it to refresh the Lean server`;

/** What a call answers a script: the verdict besides the prose. */
const LeanDiagnosticsReturnsSchema = Schema.Struct({
  output: Schema.String,
  summary: Schema.String,
  complete: Schema.Boolean,
  errors: Schema.Finite,
  sorries: Schema.Finite,
  axioms: Schema.Array(Schema.String),
});
type LeanDiagnosticsAnswer = ToolAnswer<
  typeof LeanDiagnosticsReturnsSchema.Encoded
>;

/**
 * The tool's failure under its message, with the tool's summary unless it
 * carries its own: the pool's `LeanFailed`, or a path the call could not
 * resolve. A defect is not one: it reaches `defineTool`, which logs it as
 * the tool's crash.
 */
const failsWith = (summary: string) =>
  Effect.mapError((error: LeanFailed | ToolError) =>
    error instanceof ToolError && error.summary !== undefined
      ? error
      : new ToolError(error.message, { cause: error, summary }),
  );

const diagnose = Effect.fn('LeanDiagnosticsTool.execute')(function* (
  file: string,
  command: LeanDiagnosticsInput['command'],
) {
  const call = yield* ToolContext;
  const services = yield* LeanLanguageServices;
  const absoluteFile = yield* leanFilePath(file, call);
  const {
    complete,
    diagnostics,
    text: source,
  } = yield* forCallerRun(services.fetchDiagnosticsForFile(absoluteFile));
  const counts = countBySeverity(diagnostics);
  const output = (text: string, summary: string): LeanDiagnosticsAnswer => ({
    ...executed(text, summary),
    // A script reads the verdict, not the prose.
    value: {
      output: text,
      summary,
      complete,
      // Index 0 is the error severity.
      errors: counts[0],
      sorries: diagnostics.filter(({ message }) => message.includes(SORRY))
        .length,
      axioms: declaredAxioms(source),
    },
  });

  if (!complete) {
    // Diagnostics so far are not the file's verdict: an empty list must not
    // read as a clean file, nor a partial one as all its errors.
    const pending = `Lean has not finished elaborating ${file} yet (${formatResultCount(diagnostics.length, 'diagnostic')} so far); call again to get the complete result.`;
    return output(
      command === 'list' ? withMessageList(pending, diagnostics) : pending,
      'Still elaborating',
    );
  }

  if (diagnostics.length === 0)
    return output(NO_DIAGNOSTICS_HELP, '✓ No diagnostics');

  const countsStr = formatCounts(counts);
  const header = `${file}: ${countsStr}`;
  return output(
    command === 'count' ? header : withMessageList(header, diagnostics),
    countsStr,
  );
});

export const LeanDiagnosticsTool = defineTool({
  name: 'lean_diagnostics',
  replay: 'safe',
  returns: LeanDiagnosticsReturnsSchema,
  description: `Get diagnostic messages (errors, warnings, info) for a Lean 4 file.

Commands:
- "list" (default): Full diagnostic messages with locations
- "count": Summary counts only (faster for checking if file compiles)

Tips:
- If diagnostics seem stale, use lean_file on the file to refresh the Lean server
- Lean reports nothing about axioms here. In a script, \`axioms\` lists what the file's text declares with \`axiom\`, each as its name and statement; \`#print axioms <name>\` in the file is what makes Lean list what a declaration depends on
- Import/dependency errors may not surface as diagnostics: check imports manually`,
  schema: LeanDiagnosticsInputSchema,
  execute: ({ file, command }) =>
    diagnose(file, command).pipe(failsWith('Failed to get diagnostics')),
});

export const LeanFileTool = defineTool({
  name: 'lean_file',
  description: `Refresh the Lean language server's state for one file by closing and reopening it with its current contents. Lean then re-reads its imports and re-elaborates the file.

Use this when diagnostics appear stale or after editing imports.`,
  schema: LeanFileInputSchema,
  execute: (
    input: LeanFileInput,
  ): Effect.Effect<
    ToolResult,
    ToolError,
    ToolContext | LeanLanguageServices
  > => {
    const { file } = input;
    return Effect.gen(function* () {
      const call = yield* ToolContext;
      const services = yield* LeanLanguageServices;
      yield* forCallerRun(
        services.restartFile(yield* leanFilePath(file, call)),
      );
      return executed(
        `Restarted ${file}`,
        'Restarted Lean server for this file',
      );
    }).pipe(failsWith('Command failed'));
  },
});

export const LeanProjectTool = defineTool({
  name: 'lean_project',
  description: `Run global Lean 4 language-server commands without passing a file path. Project commands require an active Lean session, so run a file-based Lean tool in the project first if none is active.

${PROJECT_COMMAND_PROSE}`,
  schema: LeanProjectInputSchema,
  execute: (
    input: LeanProjectInput,
  ): Effect.Effect<
    ToolResult,
    ToolError,
    ToolContext | LeanLanguageServices
  > => {
    const { command } = input;
    const { description } = LEAN_PROJECT_COMMANDS[command];
    return Effect.gen(function* () {
      const services = yield* LeanLanguageServices;
      yield* forCallerRun(services.executeProjectCommand(command));

      if (command === 'build') {
        return executed(
          `Build finished without errors; its output is not shown.\n\nTo read warnings, run lean_diagnostics on the relevant .lean files.`,
          description,
        );
      }

      return executed(`Executed "${command}" successfully`, description);
    }).pipe(failsWith('Command failed'));
  },
});

function executeLeanInspectTool(
  input: LeanInspectInput,
): Effect.Effect<ToolResult, ToolError, ToolContext | LeanLanguageServices> {
  const { type, file, line, column } = input;
  // Convert to 0-indexed for LSP
  const line0 = line - 1;
  const col0 = column - 1;
  const location = `${file}:${line}:${column}`;

  // The three inspections differ only in how they render an answer that
  // carries data. Resolving the model's file against the run and failing
  // on an answer that carries none is the same for all three, so it is
  // stated here once.
  const inspect = Effect.fn('inspect')(function* <K extends LeanInspection>(
    kind: K,
    empty: { readonly message: string; readonly summary: string },
    render: (
      data: LeanInspectionReply<K>,
    ) => Effect.Effect<ToolResult, ToolError>,
  ): Effect.fn.Return<
    ToolResult,
    ToolError,
    ToolContext | LeanLanguageServices
  > {
    const call = yield* ToolContext;
    const services = yield* LeanLanguageServices;
    const answer = yield* forCallerRun(
      services.inspect(kind, yield* leanFilePath(file, call), line0, col0),
    );
    if (Result.isFailure(answer)) {
      return yield* new ToolError(
        `${empty.message} at ${location}\nError: ${answer.failure}`,
        { summary: empty.summary },
      );
    }
    return yield* render(answer.success);
  });

  // Each dispatch composes one program, run once below; a failure that
  // carries no summary of its own is given the one naming the inspection.
  let program: Effect.Effect<
    ToolResult,
    ToolError,
    ToolContext | LeanLanguageServices
  >;
  switch (type) {
    case 'goal':
      program = inspect(
        'goal',
        { message: 'Could not get goal state', summary: 'No goal state' },
        (goal) =>
          Effect.succeed(
            goal.goals.length === 0
              ? executed(
                  'No goals at this position. The proof may be complete here.',
                  'No goals',
                )
              : executed(
                  goal.rendered,
                  formatResultCount(goal.goals.length, 'goal'),
                ),
          ),
      );
      break;
    case 'term_goal':
      program = inspect(
        'term_goal',
        { message: 'No expected type', summary: 'No term goal' },
        (termGoal) => Effect.succeed(executed(termGoal.goal, 'Term goal')),
      );
      break;
    case 'hover':
      program = inspect(
        'hover',
        { message: 'No information', summary: 'No hover info' },
        (hover) => {
          const text = extractHoverText(hover.contents);
          return text
            ? Effect.succeed(executed(text, 'Hover info'))
            : Effect.fail(
                new ToolError(`Empty hover response at ${location}`, {
                  summary: 'No hover info',
                }),
              );
        },
      );
      break;
  }

  return program.pipe(failsWith(`Failed to get ${type}`));
}

export const LeanInspectTool = defineTool({
  name: 'lean_inspect',
  replay: 'safe',
  description: `Inspect proof state or type information at a 1-indexed line and column in a Lean 4 file (column defaults to 1).

Use "goal" for the tactic proof state (what needs to be proved), "term_goal" for the expected type at the cursor in term mode, or "hover" for an identifier's type signature and documentation.

Goal queries return Lean's proof-state text, or a "no goals" message when none remain (the proof may be complete, or the cursor may be outside a tactic block).`,
  schema: LeanInspectInputSchema,
  execute: executeLeanInspectTool,
});

/** Resolve a Lean file once in the invoking project before the host program runs. */
function leanFilePath(file: string, call: ToolContextShape) {
  return Effect.map(
    resolveToolPath(call.env, file),
    ({ absolute }) => absolute,
  );
}

/**
 * Run a port call with the scope the resources it starts stay held in: the
 * run's, so a Lean server it starts for the run stays up until the run ends.
 */
function forCallerRun<A, E>(
  call: Effect.Effect<A, E, Scope.Scope>,
): Effect.Effect<A, E, ToolContext> {
  return Effect.flatMap(ToolContext, ({ env }) =>
    call.pipe(Scope.provide(env.run.scope)),
  );
}
