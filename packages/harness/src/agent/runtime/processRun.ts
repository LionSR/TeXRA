/**
 * A process child: a run whose one turn an external process is (a
 * background shell, a coding agent's CLI). The tool launching it supplies
 * the turn ({@link ProcessChildLaunch}); the harness registers the run
 * under the launching call, forks the turn under the run's id on the
 * session's registry, and ends the run with what the turn reports: its
 * delivery (`run.report`, queued on the parent's input by the end's
 * transaction), the process's exit (on its `run.end`), and its failure: an
 * exit other than 0, or, with no exit of its own, a report that carries a
 * failure (`message`, as a provider's SDK reported it). The process's output goes to the run's trace as it
 * arrives (`AgentTrace.output`); a row of it the store refused fails the
 * run, as it fails any run (`endVerdict`). A stop interrupts the turn, and
 * a stopped process run delivers nothing: its interruption is the fact. A
 * process child is never resumed: a later turn of the same thread is a new
 * run, and a message to one is refused (`takesFollowUps: false`).
 *
 * An external agent's own conversation ({@link externalAgentRun}) is the
 * same turn as a task's main agent: a root run a plugin's agent
 * ({@link ExternalAgent}) answers, one turn per lifecycle. It takes
 * messages: one sent to it resumes it, and the resumed lifecycle's turn is
 * what was queued, on the thread its last report names.
 */
import {
  Clock,
  Context,
  Effect,
  Exit,
  Option,
  Schema,
  SubscriptionRef,
} from 'effect';
import type { PlanRoute } from '@texra-ai/llm';
import type { PlanUsageWindow } from '@texra-ai/llm/node';

import type { PlatformServices } from '@platform/processRuntime';
import { Inbox } from '@agent/followUp/Inbox';
import { stepInstructions } from '@agent/prompt/PromptBuilder';
import { nameChild } from '@agent/runtime/agentNames';
import { commitEnd, endVerdict } from '@agent/runtime/AgentRunLifecycle';
import {
  RunRegistry,
  type AgentRunServices,
  type Launch,
  openedRun,
} from '@agent/runtime/runRegistry';
import {
  type EndError,
  registerRun,
  type RegistrationError,
} from '@agent/storage/runLifecycle';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { PluginError } from '@common/plugins/pluginManifest';
import { SessionRoots, StorageFs, WorkspaceFs } from '@platform/rootedFs';
import type { StateReadFailed } from '@shared/config/settings';
import { ToolContext, type ToolEnv } from '@tools/core/ToolTypes';
import { registeredAgent, ToolRegistry } from '@tools/toolTable';
import { ToolAvailability } from '@tools/toolAvailabilityService';
import { convertToolSchema } from '@tools/core/toolSchema';
import { readDisabledTools } from '@shared/state/disabledTools';
import type { AgentTrace } from '@agent/trace/AgentTrace';
import { logFollowUp, logUserMessage } from '@agent/trace/traceLogs';
import { followUpDisplay } from '@shared/subagentFollowup';
import { TraceEmitter } from '@agent/trace/TraceEmitter';
import { classifyAgentError } from '@common/errors/sdkError/providerErrorFormat';
import {
  exitFailure,
  type AgentConfig,
  type CommitOrdinal,
  asToolError,
  ToolError,
  generateRunId,
  runEndErrorMessage,
  RUN_OUTCOME,
  type ChildRunDelivery,
  externalAgentOf,
  type ProcessExit,
  type RunEnd,
  type RunId,
  type RunIdentity,
  type RunRecord,
} from '@shared/schemas';
import {
  childOf,
  consumedRow,
  type RegisterRunOptions,
} from '@shared/session/runFacts';
import type { QueuedFollowUp } from '@shared/session/runRows';
import type { LogWriteError } from '@shared/session/sessionLog';
import { withMessageSource } from '@shared/transcript/conversationFormat';
import {
  Approvals,
  type CellError,
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { launchEnv } from './AgentLaunchContext';
import { followUpText, openingRequest } from './messageText';
import { getDisplayedInstruction } from './sessionDescription';
import { ProjectTools } from './loop/step';
import { inRunSession } from './RunCall';
import { callRequests, workAutoApproved } from './requests';
import { HostCapabilities } from './agentToolResolution';
import { PlanQuotas } from './modelAccess/planQuotas';
import { Interactions } from './HostInteractions';
import { PeerSessions } from './peerSessions';

/** What one process turn reports as it returns. */
export interface ProcessReport {
  /** The delivery its parent reads, typed. One that carries a failure
   *  (`message`: an SDK's error result, reported without throwing) ends a
   *  run with no exit of its own failed with it, still delivered. */
  readonly report: ChildRunDelivery;
  /** How a command exited, recorded on the run's `run.end`: a code other
   *  than 0 ends the run failed, its report still delivered. */
  readonly exit?: ProcessExit;
  /** An agent's guess at the message the person sends next, recorded on
   *  the `run.end` of a turn that completed. */
  readonly suggestedFollowUp?: string;
}

/** A process run's one turn, built around the run's trace. `R` is what an
 *  external agent's turn reads of its own plugin's services. */
export interface ProcessTurn<R = never> {
  /** The turn: the whole process, its output on the trace, over the
   *  process's services (a spawner, the filesystem). A stop interrupts it:
   *  a foreign call takes its signal from that interruption
   *  (`Effect.abortSignal`). */
  readonly run: Effect.Effect<ProcessReport, Error, PlatformServices | R>;
  /** The delivery of a turn that threw. */
  readonly reportError: (error: Error) => ChildRunDelivery;
}

/**
 * A process child as the tool launching it describes it: how it reads
 * (`identity`), its record, its task label, and the turn built around the
 * trace of the run the launch registered.
 */
export interface ProcessChildLaunch {
  readonly identity: Extract<RunIdentity, { kind: 'agent' | 'process' }>;
  readonly config: RunRecord;
  readonly description: string;
  /** The turn, built around the trace of the run the launch registered. */
  readonly turn: (ctx: {
    readonly logger: AgentTrace;
    readonly runId: RunId;
  }) => ProcessTurn;
}

/** What an external agent's turn is given. */
export interface ExternalTurn {
  readonly logger: AgentTrace;
  readonly runId: RunId;
  /** What the turn is asked: the task's instruction, or the messages sent
   *  to it since its last turn. */
  readonly prompt: string;
  /** The same as a person reads it, without the envelopes that address a
   *  message to a model: what a report repeats to say what it answers. */
  readonly asked: string;
  /** The run's model string, as its configuration names it. */
  readonly model: string;
  /** The run's last report as stored (its `run.report`), null before its
   *  first turn ended: where the agent reads the thread it continues. */
  readonly previous: string | null;
  /** Whether the run's work runs unasked (`workAutoApproved`). */
  readonly autoApproved: boolean;
  /** Where the run works, as a tool's call reads it. */
  readonly env: ToolEnv;
  /** The offered tools and their contributing plugins' prompt sections.
   *  Read again on each call so a switch or a detached host revokes access. */
  readonly tools: Effect.Effect<
    {
      readonly instructions: string;
      readonly definitions: readonly {
        readonly name: string;
        readonly description?: string;
        readonly inputSchema: Readonly<Record<string, unknown>>;
        readonly call: (
          input: unknown,
        ) => Effect.Effect<string, Error, PlatformServices>;
      }[];
    },
    StateReadFailed | PluginError
  >;
}

/**
 * An agent outside the harness (a coding agent's CLI) that a plugin
 * registers by name (`Plugin.externalAgents`): a task started on it
 * (`StartOptionsSchema.externalAgent`) is answered by its turns in place of
 * the harness's loop, with its own model access, prompt and tools. `R` is
 * what its turn reads of its plugin's own services.
 */
export interface ExternalAgent<R = never> {
  readonly turn: (turn: ExternalTurn) => ProcessTurn<R>;
  /** What is known now of the quota of the account the agent signs in
   *  with, for an agent that can tell. It is read when someone asks (the
   *  `resources` tool, for each agent whose plugin is on) and never on a
   *  timer, so an agent that asks its CLI keeps the answer a while itself.
   *  It runs in a tool's call, where the process's `PlanQuotas` is too. */
  readonly quota?: Effect.Effect<AgentQuota, never, R | PlanQuotas>;
}

/** An external agent's account quota: the windows its account is metered
 *  by and when the least recent of them was learned, in epoch
 *  milliseconds, with the subscription plan that bills the same account
 *  when there is one (the two then draw on one quota); or why nothing is
 *  known. */
export type AgentQuota =
  | {
      readonly at: number;
      readonly windows: readonly PlanUsageWindow[];
      readonly plan?: PlanRoute;
    }
  | { readonly unknown: string };

/**
 * The run's terminal, from every exit of its turn (a stop landing
 * mid-turn included): the end every run program commits (`commitEnd`),
 * on the verdict every run program reads (`endVerdict`). The end's transaction delivers the report; one that
 * never wrote fails the fiber, its terminal fact gone.
 */
const endProcessChild = Effect.fnUntraced(function* (
  runId: RunId,
  reportError: ProcessTurn['reportError'],
  exit: Exit.Exit<ProcessReport, Error>,
): Effect.fn.Return<void, EndError | CellError, AgentRunServices> {
  const verdict = yield* endVerdict(
    runId,
    Exit.map(exit, (report) =>
      failureOf(report) === undefined
        ? RUN_OUTCOME.COMPLETED
        : RUN_OUTCOME.FAILED,
    ),
  );
  if (verdict === null) return;
  const {
    report,
    error,
    exit: processExit,
    suggestedFollowUp,
  } = endingOf(reportError, exit, verdict.thrown);
  yield* commitEnd(runId, {
    outcome: verdict.outcome,
    error: error ?? verdict.lost,
    ...(processExit !== undefined && { exit: processExit }),
    // A guess follows an answer: a failed or stopped turn offers none.
    ...(verdict.outcome === RUN_OUTCOME.COMPLETED &&
      suggestedFollowUp !== undefined && { suggestedFollowUp }),
    // An agent's answer is the run's reply, as a loop run's is.
    ...(report?.response !== undefined && {
      output: { response: report.response, files: [] },
    }),
    // Rows the store refused, on a turn with no failure of its own, are
    // the delivery's failure too: the parent reads what the end says.
    report:
      report !== null && error === undefined && verdict.lost !== undefined
        ? { ...report, message: runEndErrorMessage(verdict.lost) }
        : report,
  });
});

/** A process run's trace, held in its fiber's scope as a native run's is
 *  (`executeAgent`): it closes after the run's end, or with an opening
 *  that failed, and an event emitted later reaches no sink. */
const processTrace = (runId: RunId) =>
  Effect.flatMap(SessionLog, (log) =>
    Effect.acquireRelease(
      Effect.sync(() => new TraceEmitter((event) => log.publish(runId, event))),
      (trace) => Effect.sync(() => trace.close()),
    ),
  );

/** A returned turn's failure: its exit's, or the one its report carries. */
const failureOf = ({ exit, report }: ProcessReport): string | undefined => {
  const failure = exit === undefined ? undefined : exitFailure(exit);
  return failure === undefined
    ? report.message
    : `The command failed: ${failure}.`;
};

/** What the turn's exit puts on the run's end: a returned turn's report,
 *  its failure and its exit; a thrown one's error report; a stopped one's
 *  nothing. */
const endingOf = (
  reportError: ProcessTurn['reportError'],
  exit: Exit.Exit<ProcessReport, Error>,
  thrown: Error | undefined,
): {
  readonly report: ChildRunDelivery | null;
  readonly error?: RunEnd['error'];
  readonly exit?: ProcessExit;
  readonly suggestedFollowUp?: string;
} => {
  if (Exit.isSuccess(exit)) {
    const failure = failureOf(exit.value);
    return {
      ...exit.value,
      ...(failure !== undefined && {
        error: { kind: 'unexpected', message: failure },
      }),
    };
  }
  if (thrown === undefined) return { report: null };
  return {
    report: reportError(thrown),
    error: classifyAgentError(thrown),
  };
};

/**
 * Launch a process child of the calling run on the session's registry: its
 * fiber registers it under the call, builds its turn around its trace and
 * runs it. Answers its run id once the registration committed, so a launch
 * that fails before the run exists fails here with no run behind it; the
 * turn's own failure is the run's end, never the launch's.
 */
export const launchProcessChild = Effect.fn('launchProcessChild')(
  (launch: ProcessChildLaunch): Effect.Effect<RunId, ToolError, ToolContext> =>
    inRunSession((call) => {
      const parent = childOf(call, false);
      const runId = generateRunId();
      const open = Effect.gen(function* () {
        const { identity } = launch;
        yield* registerRun(runId, launch.config, {
          identity:
            identity.kind === 'agent'
              ? {
                  ...identity,
                  agent: yield* nameChild(parent.id, identity.agent),
                }
              : identity,
          takesFollowUps: false,
          parent,
          description: launch.description,
        });
        const turn = launch.turn({ logger: yield* processTrace(runId), runId });
        return openedRun(runId, turn.run, (exit) =>
          endProcessChild(runId, turn.reportError, exit),
        );
      });
      return RunRegistry.use((runs) => runs.start(runId, open, parent.id));
    }).pipe(Effect.mapError(asToolError)),
);

/** How an external agent's conversation is entered: started, with what its
 *  registration records beside its identity, or resumed for the messages
 *  queued on it, on the thread its last report names. */
type ExternalEntry = {
  /** The agent: the name a plugin registers it under for a fresh run,
   *  and for a resumed one what its start recorded
   *  (`run.start.identity.tool`), `<plugin id>:<name>`. */
  readonly agent: string;
  readonly config: AgentConfig;
} & (
  | {
      readonly kind: 'fresh';
      readonly registration: Pick<
        RegisterRunOptions,
        'grants' | 'description' | 'maxCostUsd'
      >;
    }
  | { readonly kind: 'resume'; readonly previous: string | null }
);

/**
 * Open one turn on an external agent's thread and keep its plugin loaded
 * until the turn ends. Messages sent during the turn stay queued. When
 * the run releases its id, a queued message starts the next turn.
 */
export const externalAgentRun = (
  runId: RunId,
  entry: ExternalEntry,
): Launch<
  CommitOrdinal,
  | RegistrationError
  | Schema.SchemaError
  | CellError
  | LogWriteError
  | LaunchRefused
  | StateReadFailed
  | ToolError,
  Error
> =>
  Effect.gen(function* () {
    const { agent, config } = entry;
    const log = yield* SessionLog;
    const target =
      entry.kind === 'resume'
        ? externalAgentOf(agent)
        : { plugin: undefined, name: agent };
    const { plugin, name } = target;
    const registered = yield* registeredAgent(target);
    if (!registered?.enabled)
      return yield* new LaunchRefused({
        message:
          plugin === undefined
            ? `No plugin that is on runs the agent "${name}". Turn its plugin on in the settings.`
            : `This task runs on the agent "${name}" of the plugin "${plugin}", which is not on. Turn it on in the settings; the task answers what is queued at its next message.`,
      });
    // The agent supplies its own tools. A listed plugin may explicitly
    // share additional tools. Opening this turn loads no project MCP
    // configuration, installed plugin or script.
    const services = yield* (yield* ProjectTools).services(registered.owner);
    const env = yield* launchEnv(config);
    const logger = yield* processTrace(runId);
    const tools = yield* externalTools(
      config.tools,
      runId,
      registered.owner.id,
      env,
      logger,
    );
    let activation: CommitOrdinal;
    let prompt: string;
    let asked: string;
    if (entry.kind === 'fresh') {
      // Read before the run is registered: a skill that is not enabled
      // refuses the launch and leaves no run behind.
      const request = yield* openingRequest(config, env.roots);
      activation = yield* registerRun(runId, config, {
        ...entry.registration,
        identity: {
          kind: 'agent',
          agent: config.label,
          tool: `${registered.owner.id}:${name}`,
        },
        takesFollowUps: true,
      });
      // An agent CLI is sent no media: it reads the attached files by path.
      prompt = [
        withMessageSource(request, config.messageSource),
        ...(config.mediaFiles.length === 0
          ? []
          : [
              'Attached files, to read from disk:',
              ...config.mediaFiles.map((file) => `- ${JSON.stringify(file)}`),
            ]),
      ].join('\n');
      asked = getDisplayedInstruction(config);
      logUserMessage(logger, asked, {
        from: { kind: 'user', source: config.messageSource },
      });
    } else {
      // The messages leave the queue with the activation, before the turn
      // that answers them starts: a crash mid-turn does not send them
      // twice, and an activation that fails leaves them queued.
      let queued: readonly QueuedFollowUp[] = [];
      const cell = yield* (yield* RunHistory).open(runId, {
        activation: () => Effect.void,
        claim: Effect.map(log.inbox(runId), ({ followUps }) => {
          queued = followUps;
          return followUps.map(({ followUpId }) =>
            consumedRow(runId, followUpId, 'turn'),
          );
        }),
      });
      activation = cell.opened.activatedAt;
      for (const row of queued) logFollowUp(logger, row);
      asked = queued
        .map(({ content }) => followUpDisplay(content))
        .join('\n\n');
      const now = yield* Clock.currentTimeMillis;
      prompt = queued
        .flatMap((row) => [
          followUpText(row, now),
          ...('media' in row.content && row.content.media?.length
            ? [
                '(This message had attachments, which are not passed to this agent.)',
              ]
            : []),
        ])
        .join('\n\n');
    }
    const turn = registered.agent.turn({
      logger,
      runId,
      prompt,
      asked,
      model: config.model,
      previous: entry.kind === 'resume' ? entry.previous : null,
      autoApproved: yield* workAutoApproved(runId),
      env,
      tools,
    });
    const run = Effect.provide(turn.run, services);
    return openedRun(activation, run, (exit) =>
      endProcessChild(runId, turn.reportError, exit),
    );
  });

/** Hold only the contributing plugins for this turn. No RunCall is
 * fabricated for an external process. Each tool sees the real run's
 * scope, project, permissions and question channel. */
const externalTools = Effect.fn('externalTools')(function* (
  declared: readonly string[],
  runId: RunId,
  agent: string,
  env: ToolEnv,
  logger: AgentTrace,
) {
  if (declared.length === 0)
    // @effect-diagnostics-next-line returnEffectInGen:off -- `ExternalTurn['tools']` is an effect each turn runs
    return Effect.succeed({ definitions: [], instructions: '' });
  const { roots } = env;
  const table = yield* ToolRegistry;
  const project = yield* ProjectTools;
  const runScope = yield* Effect.scope;
  const requests = yield* callRequests(runId);
  const interactions = yield* Interactions;
  const { results } = yield* ToolAvailability;
  const shared = Context.pick(
    ToolRegistry,
    ToolAvailability,
    PlanQuotas,
    ProjectTools,
    SessionRoots,
    SessionViewAccess,
    SessionLog,
    RunRegistry,
    Inbox,
    Approvals,
    Interactions,
    PeerSessions,
    WorkspaceFs,
    StorageFs,
  )(yield* Effect.context<AgentRunServices>());
  const disabled = readDisabledTools(roots.globalState);
  const off = yield* disabled;
  const contributors = [...table.entries.values()].flatMap((plugin) => {
    const tools = plugin.externalTools?.filter(({ definition }) =>
      declared.includes(definition.name),
    );
    return tools?.length && !off.has(plugin.id) ? [{ plugin, tools }] : [];
  });
  const entries = yield* Effect.forEach(
    contributors,
    Effect.fnUntraced(function* ({ plugin, tools }) {
      const services = yield* project.services(plugin);
      const host = Option.getOrUndefined(
        Context.getOption(services, HostCapabilities),
      );
      return tools.map((tool) => {
        const { name, description, schema } = tool.definition;
        const inputSchema = convertToolSchema(tool.definition);
        if (!schema || !inputSchema)
          throw new Error(`Missing schema for external tool ${name}.`);
        const call = Effect.fnUntraced(function* (input: unknown) {
          const decoded = yield* Schema.decodeUnknownEffect(schema)(input, {
            errors: 'all',
          });
          const result = yield* tool.call(decoded).pipe(
            Effect.provideService(ToolContext, {
              ...requests,
              runId,
              runScope,
              env,
              callId: crypto.randomUUID(),
              canReceiveReplies: true,
              emit: (text) => logger.output('stdout', text),
            }),
            Effect.provide(services),
            Effect.provide(shared),
            Effect.scoped,
          );
          if (result.status === 'error')
            return yield* new ToolError(result.error);
          return result.value === undefined
            ? (result.output ?? result.summary ?? '')
            : JSON.stringify(result.value);
        });
        return {
          plugin,
          available: () =>
            (!tool.requiresApproval ||
              !interactions.approvalPromptsUnavailable) &&
            (tool.hostCapability === undefined ||
              host?.of(roots.storage).has(tool.hostCapability) === true),
          exposed: { name, description, inputSchema, call },
        };
      });
    }),
  ).pipe(Effect.map((groups) => groups.flat()));
  const tools: ExternalTurn['tools'] = Effect.gen(function* () {
    const off = yield* disabled;
    const checks = (yield* SubscriptionRef.get(results)).get(roots.workspace);
    const active = off.has(agent)
      ? []
      : entries.filter(
          ({ plugin, available }) =>
            !off.has(plugin.id) &&
            available() &&
            !checks?.some(
              (check) => check.id === plugin.id && check.status === 'not-found',
            ),
        );
    const definitions = active.map(({ exposed }) => exposed);
    const sections = yield* stepInstructions(
      [...new Set(active.map(({ plugin }) => plugin))],
      [],
      null,
      { offered: definitions.map(({ name }) => name), config: roots.config },
    );
    return { definitions, instructions: Object.values(sections).join('\n') };
  });
  // @effect-diagnostics-next-line returnEffectInGen:off -- each turn runs this effect for its offered tools
  return tools;
});
