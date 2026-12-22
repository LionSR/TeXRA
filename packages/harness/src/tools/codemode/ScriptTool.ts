/**
 * The `script` tool: one JavaScript program that calls the run's tools as
 * `await tools.<name>(args)`. The program runs in the code sandbox
 * (`@agent/codeSandbox/codeSandbox`); every call it issues goes through the
 * run loop's per-call program, reached through the door on the call's
 * `RunCall` (`scriptCalls`), which commits its rows. A script a process
 * that exited cut short settles as outcome unknown: it does not run again.
 * This tool names no other tool and writes no row.
 */
import { Effect, Predicate, Result, Schema } from 'effect';

import {
  CodeSandbox,
  type ScriptOp,
  type ScriptOpResult,
} from '@agent/codeSandbox/codeSandbox';
import { programLines } from '@agent/prompt/PromptBuilder';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { RUN_LOG_MAX_LINES } from '@agent/codeSandbox/limits';
import { SCRIPT_RETURNED_HEADING } from '@shared/transcript/scriptCall';
import { ToolContext } from '@tools/core/ToolTypes';
import { inRunSession, type ScriptDoor } from '@agent/runtime/RunCall';
import { moduleRevision } from '@agent/runtime/programRun';
import {
  FinishedToolResultSchema,
  ToolError,
  type ToolFileAttachment,
  type ToolResultPayload,
  AGENT_TOOL_NAME,
  PROGRAM_TOOL_NAME,
  programOf,
  SCRIPT_TOOL_NAME,
  scriptModuleSpecifier,
} from '@shared/schemas';
import { scriptTitle } from '@shared/tools/toolInputPreview';
import { errorResult, executed } from '@tools/core/result';
import { userFeedbackText } from '@tools/core/toolResultText';
import { WAKE_TOOL_NAME } from '@tools/WakeTool';
import { fencedBlock, formatResultCount } from '@utils/text/stringUtils';

import { defineTool } from '../core/definition';
import { optionalInput, timeoutMsField } from '../core/inputSchema';
import { backgroundScript } from './backgroundScript';
import { declarationOf, globalDeclarationOf } from './declarations';
import { describeTool, searchTools } from './discovery';

const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

const ScriptInputSchema = Schema.Struct({
  code: Schema.NonEmptyString.annotate({
    description:
      'Body of an async JavaScript function. Top-level `await` is supported, and `return` sets the result. Pass LaTeX, code and other long text in `inputs`: a string literal here loses its backslashes.',
  }),
  inputs: optionalInput(
    Schema.Record(Schema.String, Schema.String),
    'Text by name, which the script reads unchanged as `inputs.<name>`. Write it as it should appear, with no JavaScript escaping.',
  ),
  title: optionalInput(
    Schema.String,
    'A short title describing the purpose of the script. Always give background scripts distinct titles so the user can follow them.',
  ),
  run_in_background: optionalInput(
    Schema.Boolean,
    'Run the script in the background instead of waiting (defaults to `false`). When `true`, the call returns its run id immediately, and the result and a summary arrive as one follow-up when it ends. One-shot runs ignore this flag and run in the foreground.',
  ),
  timeoutMs: timeoutMsField.annotate({
    description: `Wall-clock limit in milliseconds, including tool calls. Defaults to ${DEFAULT_TIMEOUT_MS / 60_000} min.`,
  }),
});
type ScriptInput = typeof ScriptInputSchema.Type;

const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 50;

const SearchArgsSchema = Schema.Tuple([
  Schema.NonEmptyString,
  Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        limit: Schema.optional(
          Schema.NullOr(
            Schema.Int.check(
              Schema.isBetween({ minimum: 1, maximum: MAX_SEARCH_LIMIT }),
            ),
          ),
        ),
      }),
    ),
  ),
]);
const DescribeArgsSchema = Schema.Tuple([Schema.NonEmptyString]);

/** A host function's answer to its argument list, as a finished call whose
 *  `value` is what the guest's `await` gets. */
type HostFunction = (
  args: unknown,
  door: Pick<ScriptDoor, 'catalog' | 'modules'>,
) => ToolResultPayload['result'];

/**
 * The script's own host functions, by name, which read the pinned catalog
 * and modules and run no tool: `name(...args)` issues an op named
 * `name()`, which no tool name can be.
 */
const HOST_FUNCTIONS: Readonly<Record<string, HostFunction>> = Object.freeze({
  searchTools: (input, { catalog }) => {
    const args = Schema.decodeUnknownResult(SearchArgsSchema)(input, {
      errors: 'all',
    });
    if (!Result.isSuccess(args)) return errorResult(args.failure.message);
    const [query, options] = args.success;
    const found = searchTools(
      catalog,
      query,
      options?.limit ?? DEFAULT_SEARCH_LIMIT,
    );
    return {
      status: 'executed',
      value: found,
      summary: `${formatResultCount(found.length, 'tool')} for "${query}"`,
    };
  },
  describeTool: (input, { catalog, modules }) => {
    const args = Schema.decodeUnknownResult(DescribeArgsSchema)(input, {
      errors: 'all',
    });
    if (!Result.isSuccess(args)) return errorResult(args.failure.message);
    const [name] = args.success;
    // A tool's declaration, or the source of a module the script may import
    // (a program's included), by its specifier or its bare name.
    const specifier = [name, scriptModuleSpecifier(name)].find((key) =>
      Object.hasOwn(modules, key),
    );
    const declaration =
      describeTool(catalog, name) ??
      (specifier === undefined ? null : modules[specifier]);
    return declaration === null
      ? errorResult(
          `No tool or module named "${name}" is offered to this script; searchTools(query) finds the tools that are.`,
        )
      : { status: 'executed', value: declaration, summary: name };
  },
});

/** The host function an op calls, by the op's name. */
const hostFunctionOf = new Map(
  Object.entries(HOST_FUNCTIONS).map(([name, answer]) => [`${name}()`, answer]),
);

/** A call's result ended the turn: the script ends with it. */
class EndedTurn extends Schema.TaggedError<EndedTurn>()('EndedTurn', {
  // The executed member of a finished result: only an executed result ends
  // the turn.
  result: FinishedToolResultSchema.members[0],
}) {}

/** What the guest's `await` gets from a finished call: its `value` (a host
 *  function's answer, a tool whose answer is data), else `{ output,
 *  summary }`; a failure rejects it, with the note of a person who declined
 *  the call. */
const guestAnswerOf = (
  result: ToolResultPayload['result'],
): Effect.Effect<ScriptOpResult, EndedTurn> => {
  if (result.status === 'error')
    return Effect.succeed({
      _tag: 'Failure',
      name: result.name ?? 'ToolFailed',
      message: result.userInstruction
        ? `${result.error}\n\n${userFeedbackText(result.userInstruction)}`
        : result.error,
    });
  if (result.endTurn === true) return Effect.fail(new EndedTurn({ result }));
  return Effect.succeed({
    _tag: 'Value',
    value:
      result.value !== undefined
        ? result.value
        : { output: result.output, summary: result.summary },
  });
};

const shown = (value: unknown): string =>
  value === undefined ? 'undefined' : JSON.stringify(value, null, 2);

const runScript = Effect.fn('ScriptTool.call')(function* (input: ScriptInput) {
  const { emit, canReceiveReplies } = yield* ToolContext;
  const title = scriptTitle(input);
  // A one-shot run has no later turn for a follow-up to reach.
  if (input.run_in_background === true && canReceiveReplies)
    return yield* inRunSession((call) =>
      Effect.gen(function* () {
        const { runId, launch, receipt } = yield* backgroundScript(
          call,
          {
            code: input.code,
            ...(input.inputs != null && { inputs: input.inputs }),
            ...(input.timeoutMs != null && { timeoutMs: input.timeoutMs }),
          },
          title ?? 'Script',
        );
        yield* (yield* RunRegistry).start(runId, launch, call.run.runId);
        return receipt;
      }),
    );
  const scriptCalls = yield* inRunSession(({ scriptCalls: open }) =>
    open === null
      ? Effect.fail(
          new ToolError('A script runs only as a call of an agent run.'),
        )
      : open({
          // What a person approving the script's agents reads: all of it.
          source: [
            input.code,
            ...Object.entries(input.inputs ?? {}).map(
              ([name, text]) => `// inputs.${name}\n${text}`,
            ),
          ].join('\n\n'),
          title: title ?? null,
        }),
  );
  // A program's run whose result its call may reuse runs the revision that
  // call recorded, or nothing: other code would answer under its name.
  const program = yield* inRunSession(({ run }) =>
    Effect.succeed(programOf(run.config)),
  );
  if (
    program?.revision !== undefined &&
    moduleRevision(scriptCalls.modules) !== program.revision
  )
    return yield* new ToolError(
      `The modules of '${program.name}' changed after its call started it, so it did not run. Call it again.`,
    );
  const sandbox = yield* CodeSandbox;
  // The last `RUN_LOG_MAX_LINES` lines the guest logged, for the result.
  const tail: string[] = [];
  let tailOmitted = 0;
  const logTail = (): string[] =>
    tail.length === 0
      ? []
      : [
          '',
          `Log (last ${formatResultCount(tail.length, 'line')}${tailOmitted > 0 ? `, ${tailOmitted} earlier omitted` : ''}):`,
          ...tail,
        ];
  // The files its calls attached, in the order their results committed:
  // they reach the model on the script's own result.
  const files: ToolFileAttachment[] = [];
  const issue = (op: ScriptOp, answer?: () => ToolResultPayload['result']) =>
    Effect.flatMap(scriptCalls.call(op, answer), (finished) => {
      for (const attached of finished.attachments)
        if (attached.content.kind === 'stored')
          files.push({
            path: attached.path,
            mimeType: attached.mimeType,
            ...(attached.description !== undefined && {
              description: attached.description,
            }),
            digest: attached.content.digest,
          });
      return guestAnswerOf(finished.result);
    });
  // The tools that are also globals, by the op name a global issues.
  const globals = new Map<string, { tool: string; positional: string }>(
    scriptCalls.catalog.flatMap(({ definition: { name }, positional }) =>
      positional === undefined
        ? []
        : [[`${name}()`, { tool: name, positional }]],
    ),
  );
  const outcome = yield* sandbox
    .run({
      source: input.code,
      tools: scriptCalls.catalog.map(({ definition }) => definition.name),
      globals: [
        ...Object.keys(HOST_FUNCTIONS),
        ...[...globals.values()].map(({ tool }) => tool),
      ],
      inputs: input.inputs ?? {},
      modules: scriptCalls.modules,
      timeout: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      call: (op: ScriptOp) => {
        const global = globals.get(op.name);
        if (global !== undefined) {
          // `name(first, opts)` is `tools.name({ ...opts, [positional]: first })`:
          // the call is the tool's, recorded as the tool's.
          const [first, rest] = Array.isArray(op.input) ? op.input : [];
          if (rest != null && !Predicate.isObject(rest))
            return Effect.succeed<ScriptOpResult>({
              _tag: 'Failure',
              name: 'TypeError',
              message: `${global.tool}() takes an options object as its second argument.`,
            });
          return issue({
            ...op,
            name: global.tool,
            input: { ...rest, [global.positional]: first },
          });
        }
        const host = hostFunctionOf.get(op.name);
        return issue(
          op,
          host === undefined ? undefined : () => host(op.input, scriptCalls),
        );
      },
      onLog: (lines, dropped) =>
        Effect.sync(() => {
          tail.push(...lines);
          const overflow = Math.max(0, tail.length - RUN_LOG_MAX_LINES);
          tail.splice(0, overflow);
          tailOmitted += dropped + overflow;
          if (lines.length > 0) emit(`${lines.join('\n')}\n`);
        }),
    })
    .pipe(
      Effect.map((value) => ({ _tag: 'Returned' as const, value })),
      Effect.catchTag('EndedTurn', (ended) => Effect.succeed(ended)),
      // A script that ends in failure still returns its log tail: the lines
      // before the failure are most of what explains it.
      Effect.catchTag('ScriptFailed', (error) =>
        Effect.fail(new ToolError([error.message, ...logTail()].join('\n'))),
      ),
    );
  if (outcome._tag === 'EndedTurn') return outcome.result;
  const { value } = outcome;
  const returned = Schema.decodeUnknownResult(Schema.Json)(value);
  const log = logTail();
  const foreground =
    input.run_in_background === true
      ? [
          'This run is one-shot, so the script ran in the foreground: no later turn would read a follow-up.',
          '',
        ]
      : [];
  return {
    ...executed(
      [...foreground, SCRIPT_RETURNED_HEADING, shown(value), ...log].join('\n'),
      title === undefined ? 'Script finished' : `Script finished: ${title}`,
    ),
    ...(files.length > 0 && { files }),
    // Its return as data: what a script's run ends with (a program's
    // value), journaled with the call.
    ...(Result.isSuccess(returned) && { value: returned.success }),
  };
});

/** What every `script` description says, before the declarations. */
const SURFACE = [
  'Write an async JavaScript function body. Await tool calls and return JSON. No recursive `script` calls.',
  'Use `Promise.all` for parallel calls. Commands and edits wait for earlier calls and block later ones. Catch `ToolFailed` or tool-specific errors.',
  `\`await searchTools(query, { limit })\` finds callable tools including unlisted MCP and plugin tools. It returns \`{ name, line }[]\` (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT}).`,
  '`await describeTool(name)` returns full `tools.<name>(args)` help or module/program source. For globals, pass the named positional field first and the rest as options.',
  '`await self(prompt, { fork, schema, model, working_directory, timeoutMs, maxCostUsd, label })` runs a child with your instructions, tools and history through the triggering message. Include later findings in `prompt`. Read `response` or `structured`. Set `fork: false` for a fresh start (required in programs).',
  `\`section(title)\` labels subsequent calls. \`console.log\` streams to the card. The result includes the last ${RUN_LOG_MAX_LINES} lines.`,
  'Use `await import(specifier)` for listed modules. No static imports or timers.',
].join('\n');

export const ScriptTool = defineTool({
  name: SCRIPT_TOOL_NAME,
  description: SURFACE,
  describe: (declared, modules, programs, offered) => {
    // The declared tools whose calls run alongside others: the rest wait
    // their turn.
    const together: string[] = [];
    const methods: string[] = [];
    const globals: string[] = [];
    for (const { definition, scriptGlobal, lane } of declared) {
      if (lane === 'parallel' || lane === 'own')
        together.push(`\`${definition.name}\``);
      if (scriptGlobal)
        globals.push(globalDeclarationOf(definition, scriptGlobal.positional));
      else methods.push(declarationOf(definition, false, '  '));
    }
    return [
      SURFACE,
      ...(offered.includes(AGENT_TOOL_NAME)
        ? [
            '`await subagent("Check notes.md", { system: "Review the argument.", tools: ["read_file"] })` starts with no chat history. Custom agents default to no tools. For a plugin agent, pass `agentName` without `system` or `tools`.',
          ]
        : []),
      ...(offered.includes(AGENT_TOOL_NAME) ||
      offered.includes(PROGRAM_TOOL_NAME)
        ? [
            'In scripts, `subagent` and `program` wait by default. Use `timeoutMs` only when waiting. `run_in_background: true` returns `{ runId }` and delivers a follow-up. One-shot runs ignore `run_in_background` and always wait. `maxCostUsd` includes descendants and is checked after each reply, so concurrent replies can exceed it.',
          ]
        : []),
      ...(offered.includes(WAKE_TOOL_NAME)
        ? [
            '`tools.wake({ afterSeconds, note })` schedules a later turn and returns immediately.',
          ]
        : []),
      // A module no tool's description names is found only here.
      ...(modules.length === 0
        ? []
        : [
            `Modules: ${modules.map((specifier) => `\`${specifier}\``).join(', ')}.`,
          ]),
      ...(programs.length === 0
        ? []
        : [`Programs for \`program(name, opts)\`:\n${programLines(programs)}`]),
      'Available signatures (TypeScript):',
      fencedBlock(
        [
          'type ToolOutput = { output: string; summary?: string };',
          'declare const tools: {',
          ...methods,
          '};',
          ...globals,
        ].join('\n'),
        'ts',
      ),
      ...(together.length === 0
        ? []
        : [`Parallel calls: ${together.join(', ')}.`]),
    ].join('\n\n');
  },
  schema: ScriptInputSchema,
  execute: runScript,
});
