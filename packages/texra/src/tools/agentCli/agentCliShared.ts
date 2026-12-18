// What the agent-CLI tools (codex.ts, claudeAgent.ts, antigravity.ts) share:
// the tool's whole call over a provider record, the card of a call, the
// record a streamed turn keeps, and the directories a CLI runs in. Host-agnostic, VS Code-free.

// Standard library imports
import * as path from 'node:path';

// Third-party imports
import {
  Clock,
  Effect,
  Exit,
  Schema,
  Scope,
  type Context,
  type Layer,
} from 'effect';

// Local imports
import { isStrictlyWithin } from '@texra-ai/worldline/node';
import {
  defineTool,
  launchProcessChild,
  type AgentTrace,
  type DefinedTool,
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
  toErrorMessage,
  previewLabel,
  truncateWithEllipsis,
  type RunId,
  type TokenUsageStats,
  type ToolCard,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

import { threadClaimsLayer, type ClaimThread } from './agentCliSessionStores';

/** How much of its prompt a delivery echoes. */
const DELIVERY_PROMPT_MAX = 200;

/**
 * What one streamed agent-CLI turn records on its child's trace: the prompt
 * it was sent, the text and thinking the agent says, the tool cards its SDK
 * reports (keyed by the id the SDK assigns each tool call), and the response
 * the turn delivers. The record is acquired in the turn's scope
 * ({@link AgentCliTurnRecord.make}), whose close fails every card still
 * open, so no dead card keeps a "Running" spinner whichever way the turn
 * ends.
 */
export class AgentCliTurnRecord {
  private readonly cards = new Map<string, ToolCardHandle>();
  private readonly responses: string[] = [];

  private readonly logger: AgentTrace;
  private constructor(logger: AgentTrace) {
    this.logger = logger;
  }

  /** A record that has logged `prompt`, whose open cards fail when the
   *  enclosing scope closes. */
  static make(
    logger: AgentTrace,
    prompt: string,
  ): Effect.Effect<AgentCliTurnRecord, never, Scope.Scope> {
    return Effect.acquireRelease(
      Effect.sync(() => {
        logger.info(prompt, { messageType: MESSAGE_TYPES.USER_MESSAGE });
        return new AgentCliTurnRecord(logger);
      }),
      (record) =>
        Effect.sync(() => {
          for (const card of record.cards.values()) card.failIfOpen();
          record.cards.clear();
        }),
    );
  }

  /** Show `log` on the card of `id`, opening it on the first log. A log with
   *  a final status closes the card. */
  show(id: string, log: ToolUseLog): void {
    const card = this.cards.get(id);
    if (card) card.update(log);
    else this.cards.set(id, this.logger.openToolCard(log));
  }

  /** The log the card of `id` shows, for a caller that merges onto it. */
  last(id: string): ToolUseLog | undefined {
    return this.cards.get(id)?.log;
  }

  /** Text the agent said: logged, and part of the response. Blank text is
   *  neither. */
  said(text: string): void {
    if (text.trim() === '') return;
    this.logger.info(text, { messageType: MESSAGE_TYPES.MODEL_RESPONSE });
    this.responses.push(text);
  }

  /** The agent's thinking, logged unless blank. */
  thought(text: string): void {
    if (text.trim() === '') return;
    this.logger.info(text, { messageType: MESSAGE_TYPES.THINKING });
  }

  /** The turn's final answer, added to the response without logging it:
   *  skipped when blank or when it repeats the text said last, as a turn
   *  that ended on its answer reports it twice. */
  answer(text: string): void {
    if (text.trim() === '' || text === this.responses.at(-1)) return;
    this.responses.push(text);
  }

  /** The turn as the provider reported it, its response what was said. */
  result(turn: Omit<AgentCliTurn, 'response'>): AgentCliTurn {
    return { response: this.responses.join('\n\n'), ...turn };
  }
}

/**
 * The card of an agent-CLI call: its prompt, and a badge when it continues
 * an existing thread.
 */
export function agentCliCallCard(
  title: string,
  prompt: string,
  followUp: boolean,
): ToolCard {
  return {
    title,
    sections: [
      ...(prompt
        ? [{ kind: 'text' as const, label: 'Prompt:', text: prompt }]
        : []),
      ...(followUp
        ? [{ kind: 'badges' as const, label: 'Mode:', badges: ['follow-up'] }]
        : []),
    ],
  };
}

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

/** One provider turn as the provider's SDK reported it. */
export interface AgentCliTurn {
  readonly response: string;
  /** The turn's own spend; null when the provider reported none. */
  readonly usage: TokenUsageStats | null;
  /** The thread a later call continues, when the provider named one. */
  readonly thread?: string;
  /** Body lines the delivery carries, failed or not (Claude's cost). */
  readonly lines?: readonly string[];
  /** Set when the provider reported the turn failed without throwing. */
  readonly failure?: string;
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
  /** The card a call states from its input. */
  readonly card?: (input: I) => ToolCard;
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
   *  launch lets the CLI do unasked. */
  prepare(
    input: I,
    place: ToolEnv,
    autoApproved: boolean,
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
    turn: ({ logger, runId, prompt, model, previous, autoApproved, env }) => {
      const thread = previous?.match(threadIn)?.[1];
      const turn = childTurn({
        family,
        attribute,
        prompt,
        runId,
        logger,
        claim: undefined,
        turn: Effect.gen(function* () {
          const launch = yield* provider.prepare(
            provider.input({ prompt, model, thread }),
            env,
            autoApproved,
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
        }),
      });
      if (thread === undefined) return turn;
      return {
        ...turn,
        reportError: (error) => {
          const report = turn.reportError(error);
          return {
            ...report,
            attributes: [
              ...(report.attributes ?? []),
              { name: attribute, value: thread },
            ],
          };
        },
      };
    },
  };
}

/**
 * An agent CLI as a tool and as a task's own agent. The tool's whole
 * `execute()`: refuse a call whose run has no later
 * turn to collect the result, claim the thread the call continues for the
 * turn's life, and launch the provider's turn as a child run that delivers
 * its result as a follow-up. The command a call gets approved is its prompt
 * after the tool's name, asked by the loop-side guard, not a step in here.
 */
export function agentCliTool<I extends { readonly prompt: string }, S, R>(
  provider: AgentCliProvider<I, S, R>,
): {
  readonly tool: DefinedTool<I, R | S | PluginToolServices>;
  /** The provider's part of its plugin, which the plugin spreads: the tool,
   *  the same agent as a task's own (`Plugin.externalAgents`), the thread
   *  claims its session layer serves, and off until a person turns it on. */
  readonly plugin: {
    readonly tools: readonly [DefinedTool<I, R | S | PluginToolServices>];
    readonly externalAgents: Readonly<Record<string, ExternalAgent<R | S>>>;
    readonly sessionLayer: Layer.Layer<S, never, PluginHold>;
    readonly toggle: 'off';
  };
} {
  const tool = defineTool({
    name: provider.name,
    description: provider.description,
    schema: provider.schema,
    card: provider.card,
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
      externalAgents: { [provider.name]: agentCliAgent(provider) },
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
    // The claim is taken with interruption masked, so it is never left
    // standing with no one to close it; only the launch is interruptible. A
    // launch that fails before its turn started closes the claim; the turn
    // closes it as it ends.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claim = yield* claimThread(resumeId);
        if (claim === undefined)
          return yield* new ToolError(
            `${provider.threadLabel} '${resumeId}' is still processing a turn. Wait for its result (a follow-up message) before sending it another instruction.`,
          );
        return yield* restore(
          Effect.suspend(() => launchTurn(provider, input, claim)),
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
  claim: Scope.Closeable | undefined,
): Effect.Effect<ToolResult, ToolError, R | PluginToolServices> {
  return Effect.gen(function* () {
    const { env, autoApproved } = yield* ToolContext;
    const launch = yield* provider.prepare(input, env, yield* autoApproved);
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
          turn: launch.turn(logger),
          claim,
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
        `Result will be delivered as a follow-up message when the turn completes. The delivery includes the ${provider.idField}. Pass it back on a later call to continue the ${provider.threadLabel}.`,
      ].join('\n'),
      `Launched ${provider.label}: ${previewLabel(input.prompt)}`,
    );
  });
}

/**
 * The agent-CLI child's one turn ({@link ProcessTurn}): the provider's turn
 * with its wall time, its usage on the child's trace, its delivery or error
 * report, and the thread's claim closed as the turn ends.
 */
function childTurn<R = never>(params: {
  family: string;
  /** The attribute that names the thread the turn ran on. */
  attribute: string;
  prompt: string;
  runId: RunId;
  logger: AgentTrace;
  turn: Effect.Effect<AgentCliTurn, ToolError, R>;
  /** The claim on the thread this turn continues, closed as it ends. */
  claim: Scope.Closeable | undefined;
}): ProcessTurn<R> {
  const { family, attribute, runId, logger, claim } = params;
  // The delivery echoes the start of the prompt the child took, first after
  // its id, so the parent's model can tell its reports apart.
  const prompt = {
    name: 'prompt',
    value: truncateWithEllipsis(params.prompt, DELIVERY_PROMPT_MAX),
  };
  const run = Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const turn = yield* params.turn;
    const wallTimeMs = (yield* Clock.currentTimeMillis) - startedAt;
    // Every turn the provider returns, a failed one included, reports its
    // spend: the child has no model rows, so its `usage` rows are its one
    // record of spend.
    if (turn.usage) logger.emit({ type: 'usage', usage: turn.usage });
    const attributes = [
      prompt,
      ...(turn.thread === undefined
        ? []
        : [{ name: attribute, value: turn.thread }]),
    ];
    if (turn.failure !== undefined) {
      logger.error(turn.failure);
      return {
        report: {
          family,
          runId,
          // The thread it ran on, so a later turn can continue it.
          attributes,
          lines: turn.lines,
          message: turn.failure,
        },
      };
    }
    return {
      report: {
        family,
        runId,
        attributes,
        wallTimeMs,
        response: turn.response,
        ...(turn.usage !== null && { usage: turn.usage }),
        lines: turn.lines,
      },
    };
  }).pipe(
    Effect.onExit((exit) =>
      claim === undefined ? Effect.void : Scope.close(claim, exit),
    ),
  );
  return {
    run,
    reportError: (error) => ({
      family,
      runId,
      attributes: [prompt],
      message: toErrorMessage(error),
    }),
  };
}
