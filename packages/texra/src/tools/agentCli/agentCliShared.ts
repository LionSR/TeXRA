// What the agent-CLI tools (codex.ts, codexCloud.ts, claudeAgent.ts,
// antigravity.ts) share: the tool's whole call over a provider record, the
// card of a call, the record of its streamed turns, and the directories a CLI
// runs in. Host-agnostic, VS Code-free.

// Standard library imports
import * as path from 'node:path';

// Third-party imports
import {
  Clock,
  Effect,
  Exit,
  Option,
  Ref,
  Schema,
  SchemaGetter,
  Scope,
  type Context,
  type FileSystem,
  type Layer,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import type { PlanQuotas } from '@texra-ai/worldline/host';
import { isStrictlyWithin } from '@texra-ai/worldline/node';
import type { PlatformServices } from '@texra-ai/worldline/host';
import {
  asToolError,
  defineTool,
  launchProcessChild,
  type AgentTrace,
  type DefinedTool,
  type AgentQuota,
  type ExternalAgent,
  type PluginHold,
  type PluginToolServices,
  type ProcessTurn,
  type ToolCardHandle,
  type ToolEnv,
  executed,
  ToolContext,
  ToolError,
  type ToolResult,
} from '@texra-ai/worldline/plugins';
import {
  AgentConfigSchema,
  MESSAGE_TYPES,
  normalizeFilePath,
  sumUsageStats,
  toErrorMessage,
  previewLabel,
  truncateWithEllipsis,
  type EditRecord,
  type RunId,
  type TokenUsageStats,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

import type { AgentModelOption } from '@texra/shared/pickerOptions';
import type { PluginCard } from '@texra/tools/texraPlugin';
import { threadClaimsLayer, type ClaimThread } from './agentCliSessionStores';
import type { AgentMcp } from './agentMcp';

/** How much of its prompt a delivery echoes. */
const DELIVERY_PROMPT_MAX = 200;

/** A turn the CLI finished, failed or not. */
interface FinishedTurn {
  /** What the agent said since the turn before it. */
  readonly response: string;
  /** Body lines the delivery carries, failed or not. */
  readonly lines?: readonly string[];
  /** Set when the provider reported the turn failed without throwing. */
  readonly failure?: string;
}

/**
 * The record of one agent CLI invocation, which its adapter reports to as
 * the CLI streams. A CLI can take several turns to answer a single prompt.
 * Each turn has its own cards and text, and is charged as it finishes. The
 * parent gets the last turn's response and the sum of the charges, on the
 * thread the CLI last named, or else the one the invocation continues
 * (`continued`, none for a fork). {@link childTurn} decides from it how
 * the invocation ended.
 */
const agentCliTurnRecord = Effect.fnUntraced(function* (
  logger: AgentTrace,
  continued: string | undefined,
  keepThread: (id: string) => Effect.Effect<void, ToolError>,
) {
  const cards = yield* Ref.make<ReadonlyMap<string, ToolCardHandle>>(new Map());
  const responses = yield* Ref.make<readonly string[]>([]);
  const spent = yield* Ref.make<TokenUsageStats | null>(null);
  const last = yield* Ref.make<FinishedTurn | undefined>(undefined);
  const thread = yield* Ref.make({ id: continued, named: false });
  const suggestion = yield* Ref.make<string | undefined>(undefined);
  /** Fail what a turn, or the invocation, left open. */
  const closeCards = Effect.flatMap(
    Ref.getAndSet(cards, new Map()),
    Effect.forEach(([, card]) => card.failIfOpen, { discard: true }),
  ).pipe(Effect.uninterruptible);
  yield* Effect.addFinalizer(() => closeCards);
  const respond = (text: string) =>
    Ref.update(responses, (earlier) => [...earlier, text]);
  const reported = Effect.all({
    turn: Ref.get(last),
    thread: Ref.get(thread),
    usage: Ref.get(spent),
    suggestedFollowUp: Ref.get(suggestion),
  });

  const record = {
    /** The child's trace, for what the adapter logs beside its turns. */
    logger,
    /** Show `log` on the card of `id`, opening it on the first log. A log
     *  with a final status closes the card. */
    show: Effect.fnUntraced(function* (id: string, log: ToolUseLog) {
      const card = (yield* Ref.get(cards)).get(id);
      if (card) return yield* card.update(() => log);
      const opened = yield* logger.openToolCard(log);
      yield* Ref.update(cards, (held) => new Map(held).set(id, opened));
    }, Effect.uninterruptible),
    /** Show what `next` makes of the log on the card of `id`, if it has
     *  one. */
    update: (id: string, next: (shown: ToolUseLog) => ToolUseLog) =>
      Effect.flatMap(
        Ref.get(cards),
        (held) => held.get(id)?.update(next) ?? Effect.void,
      ),
    /** Text the agent said: logged, and part of the response. Blank text is
     *  neither. */
    said: (text: string) =>
      text.trim() === ''
        ? Effect.void
        : Effect.andThen(
            logger.info(text, { messageType: MESSAGE_TYPES.MODEL_RESPONSE }),
            respond(text),
          ),
    /** The agent's thinking, logged unless blank. */
    thought: (text: string) =>
      text.trim() === ''
        ? Effect.void
        : logger.info(text, { messageType: MESSAGE_TYPES.THINKING }),
    /** The turn's final answer, added to the response without logging it:
     *  skipped when blank or when it repeats the text said last, as a turn
     *  that ended on its answer reports it twice. */
    answer: (text: string) =>
      Effect.flatMap(Ref.get(responses), (said) =>
        text.trim() === '' || text === said.at(-1)
          ? Effect.void
          : respond(text),
      ),
    /** The thread a later call continues from now on, whatever becomes of
     *  the rest of the invocation: name it once the CLI has kept it. */
    named: (id: string) =>
      Effect.andThen(Ref.set(thread, { id, named: true }), keepThread(id)),
    /** The agent's guess at the person's next message, when it made one. */
    suggest: (text: string | undefined) => Ref.set(suggestion, text),
    /** End a turn: close its cards and record its charge now, as a later
     *  turn can fail or be stopped before the invocation returns. */
    finish: Effect.fnUntraced(function* ({
      usage,
      ...turn
    }: Omit<FinishedTurn, 'response'> & {
      /** The turn's own charge, null when the provider reported none. */
      readonly usage: TokenUsageStats | null;
    }) {
      yield* closeCards;
      if (usage !== null) {
        yield* logger.emit({ type: 'usage', usage });
        yield* Ref.update(spent, (before) =>
          before === null ? usage : sumUsageStats([before, usage]),
        );
      }
      const response = (yield* Ref.getAndSet(responses, [])).join('\n\n');
      yield* Ref.set(last, { ...turn, response });
    }),
  };

  return { record, reported };
});

export type AgentCliTurnRecord = Effect.Success<
  ReturnType<typeof agentCliTurnRecord>
>['record'];

/** The files of an agent's change as a card's `edits` names them, from the
 *  paths the CLI gave, absolute or relative to the directory it works in. A
 *  file of the project is named by its path there, unless the run has a
 *  working directory of its own, which relative paths would start from. */
export const editedFile = (
  { roots: { workspace }, workingDirectory, cwd }: ToolEnv,
  file: string,
  deleted = false,
): EditRecord => {
  const absolute = path.resolve(cwd ?? '', file);
  const inProject =
    workspace !== undefined &&
    workingDirectory === undefined &&
    isStrictlyWithin(path.resolve(workspace), absolute);
  return {
    path: inProject
      ? normalizeFilePath(path.relative(workspace, absolute))
      : absolute,
    ...(deleted && { deleted }),
  };
};

interface AgentWorkspaceOptions {
  workingDirectory?: string;
  additionalDirectories?: string[];
}

/**
 * The working directory and any extra workspace roots for an external agent
 * SDK that needs access to the project at `workspaceRoot` (the calling
 * session's `roots.workspace`). `cwd` is the directory the call works in
 * (`ToolEnv.cwd`).
 *
 * A directory inside the workspace still adds the workspace root, so the
 * agent can inspect sibling files across the project. One outside it (for
 * example a separate git worktree) runs without inheriting the current
 * workspace as an additional root.
 */
export function buildAgentWorkspaceOptions(
  workspaceRoot: string | undefined,
  cwd: string | undefined,
): AgentWorkspaceOptions {
  if (cwd === undefined) return {};
  return workspaceRoot &&
    isStrictlyWithin(path.resolve(workspaceRoot), path.resolve(cwd))
    ? { workingDirectory: cwd, additionalDirectories: [workspaceRoot] }
    : { workingDirectory: cwd };
}

/**
 * The instruction field every agent CLI tool takes: the task for a new
 * session, or the follow-up for a resume, named by the field (`session_id`
 * or `thread_id`) that carries the thread.
 */
export const agentPromptField = (agentLabel: string, idField: string) =>
  Schema.String.annotate({
    description: `Instruction for the ${agentLabel} agent. For a new session, describe the task. For a resume (${idField} set), describe the follow-up.`,
  });

/**
 * The input field a call continues a thread with. The model may send it
 * empty or null, and either names no thread: it decodes to a thread id or
 * to nothing, so the claim, the launch and the call's card read one value.
 */
export const threadIdInput = (description: string) =>
  Schema.optional(Schema.NullOr(Schema.String))
    .annotate({ description })
    .pipe(
      Schema.decodeTo(Schema.optional(Schema.String), {
        decode: SchemaGetter.transformOptional(
          Option.filter(
            (id): id is string => typeof id === 'string' && id !== '',
          ),
        ),
        encode: SchemaGetter.passthroughSupertype(),
      }),
    );

/** A launch the provider prepared from the call's input. */
interface AgentCliLaunch {
  /** The model reference the child run is labeled with. */
  readonly modelRef: string;
  /** The receipt's first line: what launched, and how. */
  readonly launchedLine: string;
  /** The invocation, reporting its turns on the record of the run the
   *  launch registered. A stop interrupts it: the provider hands its SDK a
   *  signal that interruption aborts. */
  readonly turn: (record: AgentCliTurnRecord) => Effect.Effect<void, ToolError>;
}

/** The run’s approval policy and the tools offered to its own agent. */
export interface AgentCliAccess {
  readonly autoApproved: boolean;
  readonly answersPerson: boolean;
  readonly mcp?: AgentMcp;
}

/** What a provider supplies to be an agent-CLI tool. */
interface AgentCliProvider<I, S, R> {
  /** The agent and its driving tool's name; its delivery's envelope family
   *  is the same name with `-` for `_` (`claude_code`, `claude-code`). */
  readonly name: string;
  /** The tool's description, as the model reads it. */
  readonly description: string;
  /** Decodes the model's input. */
  readonly schema: Schema.Codec<I, unknown>;
  /** What the receipt and a failed registration call it ("Codex"). */
  readonly label: string;
  /** What one of its threads is called ("Codex thread"). */
  readonly threadLabel: string;
  /** The input field a later call continues a thread with, a
   *  {@link threadIdInput}. */
  readonly idField: keyof I & string;
  /** The plugin's thread claims, served by the step that pinned it. */
  readonly store: Context.Key<S, ClaimThread>;
  /** Whether the call branches a new thread off the one it names, which it
   *  only reads and so does not continue or claim. */
  forks?(input: I): boolean;
  /** The tool input of one turn of a task the agent answers itself
   *  ({@link agentCliAgent}): the task's model as the CLI names
   *  it, and the thread the turn continues. */
  input(turn: {
    readonly prompt: string;
    readonly model: string;
    readonly thread: string | undefined;
  }): I;
  /** The launch for `input`, working in `place`. `autoApproved` says
   *  whether the run's work is auto-approved, which decides how much the
   *  launch lets the CLI do unasked. `answersPerson` says a person reads
   *  the turn's answer and writes the next message (a task's own agent), so
   *  a guess at that message is worth asking the agent for; a model that
   *  called the tool has no use for one. */
  prepare(
    input: I,
    place: ToolEnv,
    access: AgentCliAccess,
  ): Effect.Effect<AgentCliLaunch, ToolError, R>;
}

/** The thread a call continues: the one its id field names, unless it
 *  forks. */
const continuedThread = <I>(
  provider: Pick<AgentCliProvider<I, unknown, unknown>, 'idField' | 'forks'>,
  input: I,
): string | undefined => {
  const id: unknown = input[provider.idField];
  return typeof id === 'string' && provider.forks?.(input) !== true
    ? id
    : undefined;
};

/** A provider's envelope family and the attribute that holds its thread in
 *  a delivery: its `name` and `idField` with `-` for `_`. */
const deliveryNames = ({
  name,
  idField,
}: {
  readonly name: string;
  readonly idField: string;
}) => ({
  family: name.replaceAll('_', '-'),
  attribute: idField.replaceAll('_', '-'),
});

// Both the tool description and the launch receipt reach the calling
// model. The receipt's run ID cannot continue the provider's thread.
function followUpInstructions<I, S, R>(
  provider: AgentCliProvider<I, S, R>,
): string {
  const { attribute } = deliveryNames(provider);
  return `Wait for the result in a follow-up message. If it includes a ${attribute} attribute, pass its value as ${provider.idField} on a later call to continue the ${provider.threadLabel}.`;
}

/**
 * The provider as a task's own agent (`Plugin.externalAgents`): each turn
 * is the tool's launch with the task's prompt, on the thread an earlier turn
 * of the task kept.
 */
function agentCliAgent<I extends { readonly prompt: string }, S, R>(
  provider: AgentCliProvider<I, S, R>,
): ExternalAgent<R | S> {
  const { family, attribute } = deliveryNames(provider);
  return {
    turn: ({
      logger,
      runId,
      prompt,
      asked,
      model,
      thread,
      keepThread,
      autoApproved,
      env,
      tools,
    }) =>
      childTurn<R | S>({
        family,
        attribute,
        label: provider.label,
        prompt: asked,
        runId,
        logger,
        thread,
        keepThread: (id) => Effect.mapError(keepThread(id), asToolError),
        claim: undefined,
        turn: (record) =>
          Effect.gen(function* () {
            // The MCP server and its protocol schemas load with the first turn.
            const { openAgentMcp } = yield* Effect.promise(
              () => import('./agentMcp.js'),
            );
            const launch = yield* provider.prepare(
              provider.input({ prompt, model, thread }),
              env,
              {
                autoApproved,
                answersPerson: true,
                mcp: yield* openAgentMcp(tools),
              },
            );
            if (thread === undefined) return yield* launch.turn(record);
            // The thread is this task's own, so only a tool call that named
            // it holds the claim.
            const claimThread = yield* provider.store;
            return yield* Effect.acquireUseRelease(
              claimThread(thread),
              (claim) =>
                claim === undefined
                  ? Effect.fail(
                      new ToolError(
                        `${provider.threadLabel} '${thread}' is still processing a turn another run sent it.`,
                      ),
                    )
                  : launch.turn(record),
              (claim, exit) =>
                claim === undefined ? Effect.void : Scope.close(claim, exit),
            );
          }).pipe(Effect.scoped),
      }),
  };
}

/** What an agent CLI's plugin states besides (`texraPlugin`): how a task
 *  starts on its agent. */
export interface CodingAgentFacts {
  /** Its card names the agent. */
  readonly dashboard: PluginCard;
  readonly defaultModel: string;
  readonly listModels: Effect.Effect<
    readonly AgentModelOption[],
    ToolError,
    FileSystem.FileSystem | ChildProcessSpawner
  >;
  /** The agent works away from this computer. It can call no tool of
   *  TeXRA's, and so cannot be Bot, whose work is those. */
  readonly remote?: true;
}

/**
 * An agent CLI as a tool and as a task's own agent. The tool's whole
 * `execute()`: refuse a call whose run has no later
 * turn to collect the result, claim the thread for the whole call,
 * and launch the provider in a child run that delivers
 * its result as a follow-up. The command a call gets approved is its prompt
 * after the tool's name, asked by the loop-side guard, not a step in here.
 */
export function agentCliTool<
  I extends { readonly prompt: string },
  S,
  R,
  Q = never,
>(
  provider: AgentCliProvider<I, S, R>,
  /** What the CLI says of its own account's quota (`ExternalAgent.quota`),
   *  with the services it reads beside the process's `PlanQuotas`. */
  quota?: Effect.Effect<AgentQuota, never, Q | PlanQuotas>,
): {
  readonly tool: DefinedTool<I, R | S | PluginToolServices>;
  /** The provider's part of its plugin, which the plugin spreads: the tool,
   *  the same agent as a task's own (`Plugin.externalAgents`), the thread
   *  claims its session layer serves, and off until a person turns it on. */
  readonly plugin: {
    readonly tools: readonly [DefinedTool<I, R | S | PluginToolServices>];
    readonly externalAgents: Readonly<Record<string, ExternalAgent<R | S | Q>>>;
    readonly sessionLayer: Layer.Layer<S, never, PluginHold>;
    readonly toggle: 'off';
  };
} {
  const tool = defineTool({
    name: provider.name,
    description: `${provider.description} Requires follow-up support. The launch returns a run ID. ${followUpInstructions(provider)}`,
    schema: provider.schema,
    // Its prompt, and a badge when it continues an existing thread.
    card: (input) => ({
      title: provider.name,
      sections: [
        ...(input.prompt
          ? [{ kind: 'text' as const, label: 'Prompt:', text: input.prompt }]
          : []),
        ...(continuedThread(provider, input) !== undefined
          ? [{ kind: 'badges' as const, label: 'Mode:', badges: ['follow-up'] }]
          : []),
      ],
    }),
    requiresApproval: true,
    execute: agentCliExecute(provider),
  });
  return {
    tool,
    plugin: {
      tools: [tool],
      externalAgents: {
        [provider.name]: {
          ...agentCliAgent(provider),
          ...(quota !== undefined && { quota }),
        },
      },
      sessionLayer: threadClaimsLayer(provider.store),
      toggle: 'off',
    },
  };
}

function agentCliExecute<I extends { readonly prompt: string }, S, R>(
  provider: AgentCliProvider<I, S, R>,
): (
  input: I,
) => Effect.Effect<ToolResult, ToolError, R | S | PluginToolServices> {
  return Effect.fn(`${provider.name}.execute`)(function* (input) {
    const { canReceiveReplies } = yield* ToolContext;
    // A one-shot run has no later turn to take the delivery: refuse rather
    // than launch work nobody collects.
    if (!canReceiveReplies) {
      return yield* new ToolError(
        `${provider.name} is unavailable in one-shot runs: it delivers its result as a follow-up message, and this run ends after the current cycle so no follow-up can be collected. Delegate with \`subagent\`, which returns the child's result directly.`,
      );
    }
    const resumeId = continuedThread(provider, input);
    if (resumeId === undefined)
      return yield* launchTurn(provider, input, undefined);
    const claimThread = yield* provider.store;
    // Mask interruption until the launch owns the claim. A failed launch
    // releases it here. A successful one passes it to the child run.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claim = yield* claimThread(resumeId);
        if (claim === undefined)
          return yield* new ToolError(
            `${provider.threadLabel} '${resumeId}' is still processing a turn. Wait for its result (a follow-up message) before sending it another instruction.`,
          );
        return yield* restore(
          Effect.suspend(() =>
            launchTurn(provider, input, { thread: resumeId, scope: claim }),
          ),
        ).pipe(
          Effect.onError((cause) => Scope.close(claim, Exit.failCause(cause))),
        );
      }),
    );
  });
}

/** Prepare the provider's launch and start its child run through the
 *  calling tool. Return the run id in the tool's result. */
function launchTurn<I extends { readonly prompt: string }, S, R>(
  provider: AgentCliProvider<I, S, R>,
  input: I,
  claim:
    | { readonly thread: string; readonly scope: Scope.Closeable }
    | undefined,
): Effect.Effect<ToolResult, ToolError, R | PluginToolServices> {
  return Effect.gen(function* () {
    const { env, autoApproved } = yield* ToolContext;
    const launch = yield* provider.prepare(input, env, {
      autoApproved: yield* autoApproved,
      answersPerson: false,
    });
    // An external CLI drives this agent: the CLI is both the agent name and
    // the driving tool, and `identity.tool` is what gates native-only
    // affordances (resume/rerun) off for this cohort.
    const runId = yield* launchProcessChild({
      identity: { kind: 'agent', agent: provider.name, tool: provider.name },
      // Synthetic run metadata: the CLI runs outside the normal run loop,
      // so the model's reference is stated here rather than inherited
      // from the generic AgentConfig defaults.
      config: Schema.decodeUnknownSync(AgentConfigSchema)({
        label: provider.name,
        model: launch.modelRef,
        instruction: input.prompt,
      }),
      description: input.prompt,
      turn: ({ logger, runId }) =>
        childTurn({
          ...deliveryNames(provider),
          prompt: input.prompt,
          runId,
          logger,
          label: provider.label,
          turn: launch.turn,
          thread: claim?.thread,
          claim: claim?.scope,
        }),
    }).pipe(
      Effect.mapError(
        (error) =>
          new ToolError(
            `Failed to register ${provider.label} run. ${toErrorMessage(error)}`,
            { cause: error },
          ),
      ),
    );
    return executed(
      [
        launch.launchedLine,
        `Run ID: ${runId}`,
        followUpInstructions(provider),
      ].join('\n'),
      `Launched ${provider.label}: ${previewLabel(input.prompt)}`,
    );
  });
}

/**
 * One child run ({@link ProcessTurn}) covers the whole CLI invocation.
 * Deliver its result or error and release the thread claim on every exit.
 */
function childTurn<R = never>(params: {
  family: string;
  /** The attribute that names the thread the turn ran on. */
  attribute: string;
  /** What the CLI is called in a failure. */
  label: string;
  prompt: string;
  runId: RunId;
  logger: AgentTrace;
  turn: (
    record: AgentCliTurnRecord,
  ) => Effect.Effect<void, ToolError, R | PlatformServices>;
  /** The thread the invocation continues, which a failure names until the
   *  CLI names one. A fork continues none. */
  thread: string | undefined;
  /** Record the thread on the run itself, for a task whose own later turns
   *  continue it. A tool's caller reads it in the delivery. */
  keepThread?: (id: string) => Effect.Effect<void, ToolError>;
  /** A tool transfers its claim to the child. A direct task claims inside its turn. */
  claim: Scope.Closeable | undefined;
}): ProcessTurn<R> {
  const { family, attribute, runId, logger, claim } = params;
  // The delivery echoes the start of the prompt the child took, first after
  // its id, so the parent's model can tell its reports apart.
  const prompt = {
    name: 'prompt',
    value: truncateWithEllipsis(params.prompt, DELIVERY_PROMPT_MAX),
  };
  const delivery = (thread: string | undefined) => ({
    family,
    runId,
    attributes:
      thread === undefined
        ? [prompt]
        : [prompt, { name: attribute, value: thread }],
  });
  const run = Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const { record, reported } = yield* agentCliTurnRecord(
      logger,
      params.thread,
      params.keepThread ?? (() => Effect.void),
    );
    // How the invocation ended, the same for every CLI: one that ends
    // without finishing a turn failed; one that fails after a finished turn
    // or a named thread delivers that turn and thread with the failure, so
    // neither its charge nor its thread is lost; one that fails before
    // either fails the run.
    const ended = yield* params.turn(record).pipe(
      Effect.andThen(reported),
      Effect.flatMap(({ turn }) =>
        turn === undefined
          ? Effect.fail(
              new ToolError(
                `${params.label} ended before it finished its turn.`,
              ),
            )
          : Effect.succeed(turn),
      ),
      Effect.catch(
        Effect.fnUntraced(function* (error: ToolError) {
          const { turn, thread } = yield* reported;
          if (turn === undefined && !thread.named) return yield* error;
          if (turn?.failure === undefined)
            return { response: '', ...turn, failure: error.message };
          // The SDK can also throw for the failure it reported: say it once.
          if (!error.message.includes(turn.failure))
            yield* logger.warn(
              `${params.label} also failed after its turn: ${error.message}`,
            );
          return turn;
        }),
      ),
    );
    const { thread, usage, suggestedFollowUp } = yield* reported;
    const wallTimeMs = (yield* Clock.currentTimeMillis) - startedAt;
    // What the turns cost beyond a subscription, failed or not.
    const lines = [
      ...(usage !== null && usage.cost > 0
        ? [`<cost-usd>${usage.cost.toFixed(4)}</cost-usd>`]
        : []),
      ...(ended.lines ?? []),
    ];
    if (ended.failure !== undefined) yield* logger.error(ended.failure);
    return {
      report: {
        ...delivery(thread.id),
        ...(ended.failure === undefined
          ? {
              wallTimeMs,
              response: ended.response,
              ...(usage !== null && { usage }),
            }
          : { message: ended.failure }),
        lines,
      },
      // The run's end keeps it only after an answer.
      suggestedFollowUp,
    };
  }).pipe(
    Effect.scoped,
    // The run's end keeps the reason for its parent. A person reads the
    // conversation, and a task a person started has no parent.
    Effect.tapError((error) => logger.error(toErrorMessage(error))),
    Effect.onExit((exit) =>
      claim === undefined ? Effect.void : Scope.close(claim, exit),
    ),
  );
  return {
    run,
    reportError: (error) => ({
      ...delivery(params.thread),
      message: toErrorMessage(error),
    }),
  };
}
