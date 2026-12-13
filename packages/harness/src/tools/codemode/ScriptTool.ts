/**
 * The `script` tool: one JavaScript program that calls the run's tools as
 * `await tools.<name>(args)`. The program runs in the code sandbox
 * (`@agent/codeSandbox/codeSandbox`); every call it issues goes through the
 * run loop's per-call program, reached through the door on the call's
 * `RunCall` (`scriptCalls`), which commits its rows and, on a resume, hands
 * back what they already finished. This tool names no other tool and writes
 * no row.
 */
import { Effect, Predicate, Result, Schema } from 'effect';

import {
  CodeSandbox,
  type ScriptOp,
  type ScriptOpResult,
} from '@agent/codeSandbox/codeSandbox';
import { RUN_LOG_MAX_LINES } from '@agent/codeSandbox/limits';
import { SCRIPT_RETURNED_HEADING } from '@shared/transcript/scriptCall';
import { ToolContext } from '@tools/core/ToolTypes';
import {
  noLaterTurn,
  inRunSession,
  type ScriptDoor,
} from '@agent/runtime/RunCall';
import {
  FinishedToolResultSchema,
  ToolError,
  type ToolFileAttachment,
  type ToolResultPayload,
  SCRIPT_TOOL_NAME,
  scriptModuleSpecifier,
} from '@shared/schemas';
import { scriptTitle } from '@shared/tools/toolInputPreview';
import { executed } from '@tools/core/result';
import { WAKE_TOOL_NAME } from '@tools/WakeTool';
import { fencedBlock, formatResultCount } from '@utils/text/stringUtils';

import { defineTool } from '../core/definition';
import { optionalInput, timeoutMsField } from '../core/inputSchema';
import { launchBackgroundScript } from './backgroundScript';
import { declarationOf, globalDeclarationOf } from './declarations';
import { describeTool, searchTools } from './discovery';

const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

const ScriptInputSchema = Schema.Struct({
  code: Schema.NonEmptyString.annotate({
    description:
      'Body of an async JavaScript function. Top-level `await` is supported, and `return` sets the result. Write inputs as literals in the code.',
  }),
  title: optionalInput(
    Schema.String,
    'A short title for the script, shown on its card.',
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

const hostFailure = (error: string) => ({
  status: 'error' as const,
  error,
});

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
    if (!Result.isSuccess(args)) return hostFailure(args.failure.message);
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
    if (!Result.isSuccess(args)) return hostFailure(args.failure.message);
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
      ? hostFailure(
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
 *  summary }`; a failure rejects it. */
const guestAnswerOf = (
  result: ToolResultPayload['result'],
): Effect.Effect<ScriptOpResult, EndedTurn> => {
  if (result.status === 'error')
    return Effect.succeed({
      _tag: 'Failure',
      name: result.name ?? 'ToolFailed',
      message: result.error,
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
  const { emit, env } = yield* ToolContext;
  const title = scriptTitle(input);
  // A one-shot run has no later turn for a follow-up to reach.
  if (input.run_in_background === true && !noLaterTurn(env.run))
    return yield* inRunSession((call) =>
      launchBackgroundScript(
        call,
        {
          code: input.code,
          ...(input.timeoutMs != null && { timeoutMs: input.timeoutMs }),
        },
        title ?? 'Script',
      ),
    );
  const scriptCalls = yield* inRunSession(({ scriptCalls: open }) =>
    open === null
      ? Effect.fail(
          new ToolError('A script runs only as a call of an agent run.'),
        )
      : open({ source: input.code, title: title ?? null }),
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
      onDelivered: scriptCalls.delivered,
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
  'Run a JavaScript program that calls your other tools. Write `code` as the body of an async function using top-level `await` and `return` a JSON value.',
  [
    'Globals:',
    '- `tools.<name>(args)` calls an offered tool. Scripts cannot call `script` recursively. Check its declared return type. The default is `{ output, summary? }`. Catch `ToolFailed` or the errors named by the tool.',
    '- Use `Promise.all` for concurrent reads, searches and child runs. Commands and edits wait for earlier calls and block later ones.',
    `- \`searchTools(query, { limit })\` ranks every tool you can call, those not declared below included (MCP and plugin tools), and resolves to the best \`limit\` (default ${DEFAULT_SEARCH_LIMIT}, at most ${MAX_SEARCH_LIMIT}) as \`{ name, line }[]\`.`,
    "- `describeTool(name)` resolves to a tool's full declaration, with the description of each field, or to the source of a module or program named `name`.",
    '- Global functions take one positional argument and the remaining fields as options.',
    '- `self(prompt, { fork, schema, model, timeoutMs, maxCostUsd, label })` waits for a child with your instructions and tools. It sees history through the triggering message. Include later findings in `prompt`. Read `response` or `structured` from the result. Use `fork: false` for a fresh start, required inside programs.',
    '- For `agent` and `program`, use `timeoutMs` only when waiting. One-shot runs always wait. A child’s `maxCostUsd` includes descendants and is checked after each reply, so concurrent replies can exceed it.',
    `- \`section(title)\` labels the calls that follow. \`console.log\` lines stream to the card, and the last ${RUN_LOG_MAX_LINES} return with the result.`,
  ].join('\n'),
  '`const { name } = await import(specifier)` loads a listed module by specifier (`builtIn:<module>`, shown below when available). Static `import` statements do not parse in a function body.',
  'Timers, `Date.now()` and `Math.random()` are unavailable. After an interruption, the script replays with the same loaded modules and reuses results from calls that already finished.',
].join('\n\n');

export const ScriptTool = defineTool({
  name: SCRIPT_TOOL_NAME,
  // A resume runs the script again from the top against its recorded calls:
  // each finished call is handed back from its row, never run twice.
  replay: 'safe',
  description: SURFACE,
  describe: (declared, modules, programs, offered) => {
    // The declared tools whose calls run alongside others: the rest wait
    // their turn.
    const together = declared.flatMap(({ definition, lane }) =>
      lane === 'parallel' || lane === 'own' ? [`\`${definition.name}\``] : [],
    );
    return [
      SURFACE,
      // Named only to a step that offers it.
      ...(offered.includes(WAKE_TOOL_NAME)
        ? [
            'To continue at a later time, `tools.wake({ afterSeconds, note })` returns at once and arranges a later turn of the conversation, which starts from the note.',
          ]
        : []),
      // A module no tool's description names is found only here.
      ...(modules.length === 0
        ? []
        : [
            `The modules you may import: ${modules.map((specifier) => `\`${specifier}\``).join(', ')}.`,
          ]),
      ...(programs.length === 0
        ? []
        : [
            [
              'The programs `program(name, opts)` starts:',
              ...programs.map(
                ({ name, description }) => `- \`${name}\`: ${description}`,
              ),
            ].join('\n'),
          ]),
      'The tools you declared, as TypeScript (more are callable: `searchTools` finds them):',
      fencedBlock(
        [
          'type ToolOutput = { output: string; summary?: string };',
          'declare const tools: {',
          ...declared.map(({ definition }) =>
            declarationOf(definition, false, '  '),
          ),
          '};',
          ...declared.flatMap(({ definition, scriptGlobal }) =>
            scriptGlobal === undefined
              ? []
              : [globalDeclarationOf(definition, scriptGlobal.positional)],
          ),
        ].join('\n'),
        'ts',
      ),
      ...(together.length === 0
        ? []
        : [
            `Of these, calls to ${together.join(', ')} run alongside the calls around them.`,
          ]),
    ].join('\n\n');
  },
  schema: ScriptInputSchema,
  execute: runScript,
});
