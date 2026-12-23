// What the agent-CLI tools (codex.ts, claudeAgent.ts, antigravity.ts) share:
// the tool's whole call over a provider record, the card of a call, the
// record of its streamed turns, and the directories a CLI runs in. Host-agnostic, VS Code-free.

// Standard library imports
import * as path from 'node:path';

// Third-party imports
import {
  Clock,
  Effect,
  Exit,
  Ref,
  Schema,
  Scope,
  type Context,
  type Layer,
} from 'effect';

// Local imports
import type { PlanQuotas } from '@texra-ai/worldline/host';
import { isStrictlyWithin } from '@texra-ai/worldline/node';
import type { PlatformServices } from '@texra-ai/worldline/host';
import {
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
  sumUsageStats,
  toErrorMessage,
  previewLabel,
  truncateWithEllipsis,
  type RunId,
  type TokenUsageStats,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

import { threadClaimsLayer, type ClaimThread } from './agentCliSessionStores';
import type { AgentMcp } from './agentMcp';

/** How much of its prompt a delivery echoes. */
const DELIVERY_PROMPT_MAX = 200;

/**
 * The trace of one agent CLI invocation, for the caller's scope. A CLI can
 * take several turns to answer a single prompt. Each turn has its own cards
 * and text. The parent gets the last turn's response and the sum of the
 * reported usage.
 */
export const agentCliTurnRecord = Effect.fnUntraced(function* (
  logger: AgentTrace,
) {
  const cards = yield* Ref.make<ReadonlyMap<string, ToolCardHandle>>(new Map());
  const responses = yield* Ref.make<readonly string[]>([]);
  const spent = yield* Ref.make<TokenUsageStats | null>(null);
  /** Fail what a turn, or the invocation, left open. */
  const closeCards = Effect.flatMap(
    Ref.getAndSet(cards, new Map()),
    Effect.forEach(([, card]) => card.failIfOpen, { discard: true }),
  ).pipe(Effect.uninterruptible);
  yield* Effect.addFinalizer(() => closeCards);
  const respond = (text: string) =>
    Ref.update(responses, (earlier) => [...earlier, text]);

  return {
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
    /** Record each charge when the CLI reports it. A later turn can fail or
     *  be stopped before the invocation returns a result. */
    finish: Effect.fnUntraced(function* ({
      usage,
      ...turn
    }: Omit<AgentCliTurn, 'response'>): Effect.fn.Return<AgentCliTurn> {
      yield* closeCards;
      if (usage !== null) {
        yield* logger.emit({ type: 'usage', usage });
        yield* Ref.update(spent, (before) =>
          before === null ? usage : sumUsageStats([before, usage]),
        );
      }
      return {
        ...turn,
        response: (yield* Ref.getAndSet(responses, [])).join('\n\n'),
        usage: yield* Ref.get(spent),
      };
    }),
  };
});

export type AgentCliTurnRecord = Effect.Success<
  ReturnType<typeof agentCliTurnRecord>
>;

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

/** The thread a call's id field names: none when the id is absent or
 *  empty, as the tools' schemas take an empty string. */
export const namedThread = (
  id: string | null | undefined,
): string | undefined => (id === '' ? undefined : (id ?? undefined));

/** The result of one agent CLI invocation. */
export interface AgentCliTurn {
  readonly response: string;
  /** Sum of the reported charges, null when the provider reported none. */
  readonly usage: TokenUsageStats | null;
  /** The thread a later call continues, when the provider named one. */
  readonly thread?: string;
  /** Body lines the delivery carries, failed or not (Claude's cost). */
  readonly lines?: readonly string[];
  /** Set when the provider reported the turn failed without throwing. */
  readonly failure?: string;
  /** The agent's guess at the message the person sends next, when the
   *  launch asked for one and the agent made it. */
  readonly suggestedFollowUp?: string;
}

/** A launch the provider prepared from the call's input. */
interface AgentCliLaunch {
  /** The model reference the child run is labeled with. */
  readonly modelRef: string;
  /** The receipt's first line: what launched, and how. */
  readonly launchedLine: string;
  /** The turn, on the trace of the run the launch registered. A stop
   *  interrupts it: the provider hands its SDK a signal that interruption
   *  aborts. */
  readonly turn: (logger: AgentTrace) => Effect.Effect<AgentCliTurn, ToolError>;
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
  /** Where the approved command runs, when the call's own directory is not
   *  it (`ToolCommand.cwd`). */
  readonly cwd?: 'unknown';
  /** What the receipt and a failed registration call it ("Codex"). */
  readonly label: string;
  /** What one of its threads is called ("Codex thread"). */
  readonly threadLabel: string;
  /** The input field a later call continues a thread with. */
  readonly idField: keyof I & string;
  /** The plugin's thread claims, served by the step that pinned it. */
  readonly store: Context.Key<S, ClaimThread>;
  /** The thread the call continues, if any. */
  resumeId(input: I): string | undefined;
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
 * is the tool's launch with the task's prompt, on the thread the task's
 * last report names. The report is the stored envelope a tool's delivery
 * renders to, whose attribute after the provider's `idField` (`-` for `_`)
 * holds that thread; a failed turn's report repeats the thread it
 * continued, so the turn after it still finds it.
 */
function agentCliAgent<I extends { readonly prompt: string }, S, R>(
  provider: AgentCliProvider<I, S, R>,
): ExternalAgent<R | S> {
  const { family, attribute } = deliveryNames(provider);
  // Read attribute by attribute: a value holds no `"` (the envelope escapes
  // it) but may hold `>`, as the echoed prompt of "show x > 0" does.
  const threadIn = new RegExp(
    `^<[\\w-]+(?: [\\w-]+="[^"]*")*? ${attribute}="([^"]+)"`,
  );
  return {
    turn: ({
      logger,
      runId,
      prompt,
      asked,
      model,
      previous,
      autoApproved,
      env,
      tools,
    }) => {
      const thread = previous?.match(threadIn)?.[1];
      return childTurn<R | S>({
        family,
        attribute,
        prompt: asked,
        runId,
        logger,
        resumeId: thread,
        claim: undefined,
        turn: Effect.gen(function* () {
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
          if (thread === undefined) return yield* launch.turn(logger);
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
                : launch.turn(logger),
            (claim, exit) =>
              claim === undefined ? Effect.void : Scope.close(claim, exit),
          );
        }).pipe(Effect.scoped),
      });
    },
  };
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
        ...(provider.resumeId(input) !== undefined
          ? [{ kind: 'badges' as const, label: 'Mode:', badges: ['follow-up'] }]
          : []),
      ],
    }),
    command: {
      text: (input) => `[${provider.name}] ${input.prompt}`,
      ...(provider.cwd !== undefined && { cwd: provider.cwd }),
    },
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
    const resumeId = provider.resumeId(input);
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
          turn: Effect.andThen(
            logger.info(input.prompt, {
              messageType: MESSAGE_TYPES.USER_MESSAGE,
            }),
            launch.turn(logger),
          ),
          resumeId: claim?.thread,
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
  prompt: string;
  runId: RunId;
  logger: AgentTrace;
  turn: Effect.Effect<AgentCliTurn, ToolError, R | PlatformServices>;
  /** A failed launch can retry the requested thread. A fork has none. */
  resumeId: string | undefined;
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
    const turn = yield* params.turn;
    const wallTimeMs = (yield* Clock.currentTimeMillis) - startedAt;
    if (turn.failure !== undefined) {
      yield* logger.error(turn.failure);
      return {
        report: {
          ...delivery(turn.thread ?? params.resumeId),
          lines: turn.lines,
          message: turn.failure,
        },
      };
    }
    return {
      report: {
        ...delivery(turn.thread),
        wallTimeMs,
        response: turn.response,
        ...(turn.usage !== null && { usage: turn.usage }),
        lines: turn.lines,
      },
      suggestedFollowUp: turn.suggestedFollowUp,
    };
  }).pipe(
    Effect.onExit((exit) =>
      claim === undefined ? Effect.void : Scope.close(claim, exit),
    ),
  );
  return {
    run,
    reportError: (error) => ({
      ...delivery(params.resumeId),
      message: toErrorMessage(error),
    }),
  };
}
