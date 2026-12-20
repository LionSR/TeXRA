/**
 * `self(prompt, opts)`: a script's function that runs this agent again, as
 * a child of the call. Forked (the default), the child continues the
 * conversation as it stood when the script started, with `prompt` added to
 * the message that started it (`forkSeed`); fresh, it starts with no earlier
 * conversation, from `prompt` and the conversation's files and memories.
 * Either way `selfTask` frames `prompt` as the one part of the script's work
 * the child does. It is the same agent with
 * the same tools, so nothing is proposed: the user approved the script.
 * It runs on the conversation's model, in the conversation's working
 * directory, unless the call names another, and its call holds it to the
 * limits every child launch takes (`CHILD_FIELDS`).
 * The default goal strategy (`builtIn:goal`) is this function in a loop:
 * forked rounds, and a fresh one that judges a round's `done`.
 */
import {
  Context,
  type Deferred,
  Effect,
  Result,
  Schema,
  ScopedRef,
} from 'effect';

import { forkSeed } from '@agent/runtime/forkRun';
import {
  inRunSession,
  type RunToolCall,
  type ScriptScope,
} from '@agent/runtime/RunCall';
import { readAgentConfig } from '@agent/storage/runOwnership';
import { childModel, childResult } from '@agent/runtime/delegation/AgentTool';
import {
  ChildResultSchema,
  childOutputSchema,
  countLaunch,
  failedResult,
  printSubagentProgress,
  withinTime,
} from '@agent/runtime/delegation/agentChild';
import { executeSubagentInBand } from '@agent/runtime/delegation/childLaunch';
import {
  CHILD_FIELDS,
  rejectUnusableWorkingDirectory,
} from '@agent/runtime/delegation/inputFields';
import {
  backgroundScriptOf,
  generateRunId,
  runsScript,
  SELF_TOOL_NAME,
  ToolError,
} from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault, optionalInput } from '@tools/core/inputSchema';

const SelfInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString.annotate({
    description: 'The specific task for this child run.',
  }),
  fork: nullishWithDefault(
    Schema.Boolean,
    true,
    'Include conversation history through the triggering message (defaults to `true`). Set `false` to start fresh. Must be `false` inside programs.',
  ),
  schema: optionalInput(
    Schema.Record(Schema.String, Schema.Unknown),
    'JSON Schema object for the expected output. The run finishes by submitting a value matching this schema, returned as `structured`.',
  ),
  ...CHILD_FIELDS,
});
type SelfInput = typeof SelfInputSchema.Type;

/**
 * The conversation a call's run belongs to: the run itself, in its own
 * turn; for a background script, the conversation it launched from (its
 * recorded parent, whether or not it was since detached), with the call
 * that launched it; null for a program's script, which is its own agent and
 * has none.
 */
export const conversationOf = Effect.fn('conversationOf')(function* ({
  run,
}: Pick<RunToolCall, 'run'>) {
  if (!runsScript(run.config)) return { id: run.runId, scriptStart: null };
  if (backgroundScriptOf(run.config) === null) return null;
  const start = (yield* (yield* SessionLog).facts(run.runId))?.start;
  if (!start?.parent)
    return yield* new ToolError(
      `The script ${run.runId} has no record of the conversation it launched from.`,
    );
  return { id: start.parent.id, scriptStart: start.parent.call ? start : null };
});

// Background scripts omit their parent's input files and instructions.
// Recover them once per script. Read the history only if a child forks.
const selfSetup = Effect.fn('self.setup')(function* (call: RunToolCall) {
  const { run } = call;
  const source = yield* conversationOf(call);
  let config = run.config;
  if (source === null) return { config, fork: null };
  if (source.id !== run.runId) {
    const parent = yield* (yield* SessionLog).facts(source.id);
    const original = yield* readAgentConfig(parent);
    if (!parent?.start || original === null || source.scriptStart === null)
      return yield* new ToolError(
        `self() needs the conversation the script ${run.runId} launched from, and the call that launched it.`,
      );
    config = original;
  }
  const fork = yield* Effect.cached(
    forkSeed(source.id, source.scriptStart, config),
  );
  return { config, fork };
});

type Setup = ReturnType<typeof selfSetup>;
const ConversationSetup = Context.Service<
  Deferred.Deferred<Effect.Success<Setup>, Effect.Error<Setup>>
>('@texra-ai/worldline/agent/ConversationSetup');

const runSelf = Effect.fn('self.call')(function* (
  call: RunToolCall,
  input: SelfInput,
  script: ScriptScope,
) {
  const { run } = call;
  const { config, fork } = yield* script.shared(
    ConversationSetup,
    selfSetup(call),
  );
  if (input.fork && fork === null)
    return yield* new ToolError(
      "A program's script has no conversation to fork: call self() with `fork: false`.",
    );
  // A fork's seed holds the conversation's prompt, which names the
  // conversation's directory; only a fresh child can work in another.
  if (input.fork && input.working_directory != null)
    return yield* new ToolError(
      'A fork continues this conversation in its working directory: call self() with `fork: false` to work in `working_directory`.',
    );
  const name = config.label;
  const outputSchema = yield* childOutputSchema(input.schema);
  const notify = printSubagentProgress(name, call.emit);

  // A model the call names is chosen as `subagent()` chooses one: it runs, or
  // the call fails. None named, the child runs on the conversation's.
  const model =
    input.model == null ? undefined : yield* childModel(call, input.model);
  if (model !== undefined && typeof model !== 'string') return model;
  const unusable = yield* rejectUnusableWorkingDirectory(
    input.working_directory,
  );
  if (unusable) return unusable;
  const limited = yield* countLaunch(script, name);
  if (limited !== null) return limited;
  const runId = generateRunId();
  const { script: _script, ...launch } = config;
  const launched = yield* Effect.result(
    Effect.gen(function* () {
      // Prepare shared history outside the individual child's timeout.
      const forked = input.fork && fork !== null ? yield* fork : null;
      const task = selfTask(input.prompt, forked !== null);
      // The child's first message is its task or its seed, never its
      // parent's launch, so it renders none of the skills that launch
      // activated; forked, it holds the activations its seed copies.
      const { skills: _skills, ...record } = forked?.record ?? {
        ...launch,
        model: (yield* ScopedRef.get(run.model)).modelId,
        instruction: task,
        displayInstruction: input.prompt,
      };
      return yield* withinTime(
        input.timeoutMs,
        executeSubagentInBand(
          call,
          runId,
          {
            ...record,
            // A fork on a named model keeps its seed's binding, as a model
            // switch keeps the conversation's: the child's bind rejects a
            // model that conversation's format cannot run on.
            ...(model !== undefined && { model }),
            // A directory the call names is the child's own working copy;
            // none named, it works where the conversation does.
            ...(input.working_directory !== undefined && {
              workingDirectory: input.working_directory,
            }),
            outputSchema,
            // It runs as its caller, offered the installed plugins' tools as
            // a top-level run is, unless its caller's launch named exactly
            // its tools.
            toolScope: record.toolScope ?? 'topLevel',
          },
          {
            ...(forked !== null && { seed: forked.seed(runId, task) }),
            maxCostUsd: input.maxCostUsd,
          },
          notify,
        ),
      );
    }),
  );
  return Result.isFailure(launched)
    ? failedResult(name, launched.failure)
    : yield* childResult(call, name, launched.success, undefined);
});

/**
 * The message a run of you that `self()` started reads its prompt in. Without
 * it the child cannot tell its part from the task its parent's script is
 * doing: forked, the request above it is that task; either way it holds the
 * same tools, and a child that takes on the whole task runs it again, its
 * own `self()` calls and the parent's waits included.
 */
function selfTask(prompt: string, forked: boolean): string {
  const context = forked
    ? 'Your script is already handling the request above.'
    : 'Your script is handling a larger request.';
  return `${context} It called self() to delegate the task below. Complete only that task and return the result. Do not start further self() runs for it.\n\n<task>\n${prompt}\n</task>`;
}

/** The `self` function of a script. */
export const SelfTool = defineTool({
  name: SELF_TOOL_NAME,
  // A script's calls run beside each other.
  lane: 'own',
  // Offered with the script tool: only a script calls it.
  scriptGlobal: { positional: 'prompt', withScript: true },
  returns: ChildResultSchema,
  description: `Call \`self(prompt, opts)\` inside a script to delegate one part of your work with your instructions and tools. It waits for the result. The default fork includes history through the triggering message. Pass later findings in \`prompt\`. Set \`fork: false\` for a fresh start, required inside programs or when switching to an incompatible model.

The child uses your model and working directory unless you specify \`model\`, or \`working_directory\` with \`fork: false\`. Failures reject with \`AgentFailed\`, \`TimedOut\`, \`BudgetExceeded\`, \`Skipped\` or \`ModelUnavailable\`.`,
  schema: SelfInputSchema,
  execute: Effect.fn('SelfTool.execute')(function* (input: SelfInput) {
    return yield* inRunSession((call) =>
      call.script === null
        ? Effect.fail(new ToolError('self() runs only inside a script.'))
        : runSelf(call, input, call.script),
    );
  }),
});
