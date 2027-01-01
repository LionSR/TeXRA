/**
 * A process child: a run whose one turn an external process is (a
 * background shell, a coding agent's CLI). The tool launching it supplies
 * the turn ({@link ProcessChildLaunch}); the harness registers the run
 * under the launching call, builds and forks the turn under the run's id on
 * the session's registry, and ends the run with what the turn reports: its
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
 * what was queued, on the thread an earlier turn kept (`EXTERNAL_THREAD`), or
 * all the run was ever asked when none did.
 */
import { Clock, Context, Deferred, Effect, Exit, Option, Schema } from 'effect';

import type { PluginContext } from '@platform/processRuntime';
import { turnInput } from '@agent/followUp/FollowUpReader';
import { Inbox } from '@agent/followUp/Inbox';
import { pluginSections } from '@agent/prompt/PromptBuilder';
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
  RUN_LIFECYCLE_CHANNEL,
} from '@agent/storage/runLifecycle';
import { LaunchRefused } from '@common/errors/agentErrors';
import { SessionRoots, type WorkspaceRoots } from '@platform/workspaceRoots';
import { AppState, type StateReadFailed } from '@shared/config/settings';
import { ToolContext, type ToolEnv } from '@tools/core/ToolTypes';
import { registeredAgent, switchedOff, ToolRegistry } from '@tools/toolTable';
import { ToolAvailability } from '@tools/toolAvailability';
import { convertToolSchema } from '@tools/core/toolSchema';
import type { AgentTrace } from '@shared/session/agentTrace';
import {
  EXTERNAL_THREAD,
  type ExternalTurn,
  type ProcessReport,
  type ProcessTurn,
} from '@tools/externalAgent';
import { factRows } from '@tools/plugins';
import { logFollowUp, logUserMessage } from '@agent/trace/traceLogs';
import { followUpDisplay } from '@shared/subagentFollowup';
import { logFailure } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { openTrace } from '@shared/session/agentTrace';
import { classifyAgentError } from '@common/errors/failureVerdict';
import {
  exitFailure,
  type AgentConfig,
  type CommitOrdinal,
  asToolError,
  ToolError,
  generateRunId,
  runEndErrorMessage,
  RUN_OUTCOME,
  externalAgentOf,
  factName,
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
import type {
  LogWriteError,
  SessionLogShape,
} from '@shared/session/sessionLog';
import { withMessageSource } from '@shared/transcript/conversationFormat';
import { DELIVERY_FAMILY } from '@shared/deliveryTags';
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
import { asksApproval, HostCapabilities } from './agentToolResolution';
import { PlanQuotas } from '@model/planQuotas';
import { Interactions } from './HostInteractions';
import { PeerSessions } from './peerSessions';

/**
 * A process child as the tool launching it describes it: how it reads
 * (`identity`), its record, its task label, and the turn built around the
 * trace of the run the launch registered. An agent's transcript opens with
 * its record's displayed instruction, from the calling run: the turn does
 * not log it.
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

/**
 * The run's terminal, from every exit of its turn (a stop landing
 * mid-turn included): the end every run program commits (`commitEnd`),
 * on the verdict every run program reads (`endVerdict`). The end's
 * transaction delivers the report; one that never wrote fails the fiber,
 * its terminal fact gone.
 */
const endProcessChild = Effect.fnUntraced(function* (
  runId: RunId,
  kind: RunIdentity['kind'],
  turn: ProcessTurn | undefined,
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
  const { outcome, thrown, lost } = verdict;
  if (Exit.isFailure(exit)) {
    // The turn words its failure. One that was never built, or that throws
    // as it does so, leaves the error alone.
    const reportOf = (error: Error) =>
      Effect.sync(() => turn?.reportError(error)).pipe(
        Effect.catchDefect((defect) =>
          Effect.as(
            logFailure(
              RUN_LIFECYCLE_CHANNEL,
              `Run ${runId}: its turn could not report its failure`,
            )(defect),
            undefined,
          ),
        ),
        Effect.map(
          (report) =>
            report ?? {
              family: DELIVERY_FAMILY[kind],
              runId,
              message: toErrorMessage(error),
            },
        ),
      );
    // A stop delivers nothing, even one whose cleanup failed.
    return yield* commitEnd(runId, {
      outcome,
      error: thrown === undefined ? lost : classifyAgentError(thrown),
      report:
        outcome === RUN_OUTCOME.CANCELLED || thrown === undefined
          ? null
          : yield* reportOf(thrown),
    });
  }
  const { report, exit: processExit, suggestedFollowUp } = exit.value;
  const failure = failureOf(exit.value);
  yield* commitEnd(runId, {
    outcome,
    error:
      failure === undefined ? lost : { kind: 'unexpected', message: failure },
    ...(processExit !== undefined && { exit: processExit }),
    // A guess follows an answer: a failed or stopped turn offers none.
    ...(outcome === RUN_OUTCOME.COMPLETED &&
      suggestedFollowUp !== undefined && { suggestedFollowUp }),
    // An agent's answer is the run's reply, as a loop run's is.
    ...(report.response !== undefined && {
      output: { response: report.response, files: [] },
    }),
    // Rows the store refused, on a turn with no failure of its own, are
    // the delivery's failure too: the parent reads what the end says.
    report:
      failure === undefined && lost !== undefined
        ? { ...report, message: runEndErrorMessage(lost) }
        : report,
  });
});

/** A returned turn's failure: its exit's, or the one its report carries. */
const failureOf = ({ exit, report }: ProcessReport): string | undefined => {
  const failure = exit === undefined ? undefined : exitFailure(exit);
  return failure === undefined
    ? report.message
    : `The command failed: ${failure}.`;
};

/**
 * The run of one turn, over its plugin's `services`, and its end. `build`
 * calls the plugin's code inside the run, so one that throws ends the run as
 * a turn that throws does.
 */
const turnRun = <A>(
  answer: A,
  runId: RunId,
  kind: RunIdentity['kind'],
  build: Effect.Effect<ProcessTurn>,
  services: PluginContext = Context.empty(),
) => {
  let turn: ProcessTurn | undefined;
  return openedRun(
    answer,
    Effect.flatMap(build, (built) => {
      turn = built;
      return built.run;
    }).pipe(Effect.provide(services)),
    (exit) => endProcessChild(runId, kind, turn, exit),
  );
};

/**
 * Launch a process child of the calling run on the session's registry: its
 * fiber registers it under the call, then builds its turn around its trace
 * and runs it. Answers its run id once the registration committed, so a launch
 * that fails before the run exists fails here with no run behind it; the
 * turn's own failure is the run's end, never the launch's.
 */
export const launchProcessChild = Effect.fn('launchProcessChild')(
  (launch: ProcessChildLaunch): Effect.Effect<RunId, ToolError, ToolContext> =>
    inRunSession((call) => {
      const parent = childOf(call, false);
      const runId = generateRunId();
      const open = Effect.gen(function* () {
        const log = yield* SessionLog;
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
        const logger = yield* openTrace((event) => log.publish(runId, event));
        // An agent's instruction is its parent's message, not the person's.
        const asked = getDisplayedInstruction(launch.config);
        if (identity.kind === 'agent' && asked)
          yield* logUserMessage(logger, asked, {
            from: {
              kind: 'run',
              runId: parent.id,
              uid: (yield* log.facts(parent.id))?.start?.uid,
            },
          });
        return turnRun(
          runId,
          runId,
          identity.kind,
          Effect.sync(() => launch.turn({ logger, runId })),
        );
      });
      return RunRegistry.use((runs) => runs.start(runId, open, parent.id));
    }).pipe(Effect.mapError(asToolError)),
);

/** How an external agent's conversation is entered: started, with what its
 *  registration records beside its identity, or resumed for the messages
 *  queued on it. */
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
  | { readonly kind: 'resume' }
);

/** The task a run opens on, as an agent outside the harness is sent it: no
 *  media, which it reads by path from disk. */
const openingPrompt = Effect.fn('openingPrompt')(function* (
  config: AgentConfig,
  roots: WorkspaceRoots,
) {
  const request = yield* openingRequest(config, roots);
  return [
    withMessageSource(request, config.messageSource),
    ...(config.mediaFiles.length === 0
      ? []
      : [
          'Attached files, to read from disk:',
          ...config.mediaFiles.map((file) => `- ${JSON.stringify(file)}`),
        ]),
  ].join('\n');
});

/** The messages earlier turns of `runId` were asked, in order. */
const readMessages = Effect.fnUntraced(function* (
  log: SessionLogShape,
  runId: RunId,
) {
  const rows = yield* log.rows(runId, ['followup.queued', 'followup.consumed']);
  const read = new Set(
    rows.flatMap((row) =>
      row.type === 'followup.consumed' && row.disposition === 'turn'
        ? [row.followUpId]
        : [],
    ),
  );
  return rows.flatMap((row) =>
    row.type === 'followup.queued' && read.has(row.followUpId) ? [row] : [],
  );
});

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
    const logger = yield* openTrace((event) => log.publish(runId, event));
    const tools = yield* externalTools(
      config.tools,
      runId,
      registered.owner.id,
      env,
      logger,
    );
    const threadFact = { plugin: registered.owner.id, ...EXTERNAL_THREAD };
    const kept = (yield* log.facts(runId))?.facts[factName(threadFact)]?.value;
    const thread = Schema.is(EXTERNAL_THREAD.schema)(kept) ? kept : undefined;
    let recorded = thread;
    const keepThread = (id: string) =>
      Effect.suspend(() => {
        if (id === recorded) return Effect.void;
        const { plugin, kind, version } = threadFact;
        return log
          .transact(factRows([{ plugin, kind, version, value: id }], runId))
          .pipe(
            Effect.andThen(Effect.sync(() => void (recorded = id))),
            Effect.uninterruptible,
          );
      });
    const turnFor = (prompt: string, asked: string, autoApproved: boolean) =>
      registered.agent.turn({
        logger,
        runId,
        prompt,
        asked,
        model: config.model,
        thread,
        keepThread,
        autoApproved,
        env,
        tools,
      });
    if (entry.kind === 'fresh') {
      // Read before the run is registered: a skill that is not enabled
      // refuses the launch and leaves no run behind.
      const prompt = yield* openingPrompt(config, env.roots);
      const activation = yield* registerRun(runId, config, {
        ...entry.registration,
        identity: {
          kind: 'agent',
          agent: config.label,
          tool: `${registered.owner.id}:${name}`,
        },
        takesFollowUps: true,
      });
      const asked = getDisplayedInstruction(config);
      yield* logUserMessage(logger, asked, {
        from: { kind: 'user', source: config.messageSource },
      });
      const autoApproved = yield* workAutoApproved(runId);
      return turnRun(
        activation,
        runId,
        'agent',
        Effect.sync(() => turnFor(prompt, asked, autoApproved)),
        services,
      );
    }
    const autoApproved = yield* workAutoApproved(runId);
    // With no thread kept, the agent has seen nothing of this run.
    const opening =
      thread === undefined
        ? yield* openingPrompt(config, env.roots)
        : undefined;
    const turn = yield* Deferred.make<ProcessTurn>();
    let queued: readonly QueuedFollowUp[] = [];
    // The messages leave the queue with the activation, once the turn that
    // answers them is built and before it starts: a crash mid-turn does not
    // send them twice, and an activation that fails leaves them queued. The
    // turn reads what any reader takes at a turn's end, when it commits.
    const cell = yield* (yield* RunHistory).open(runId, {
      activation: () => Effect.void,
      claim: Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        queued = turnInput((yield* log.inbox(runId)).followUps, now);
        // Only notes not yet due, or nothing left: no turn to start.
        if (queued.length === 0)
          return yield* new LaunchRefused({
            message: `The agent "${name}" has no message due to answer.`,
          });
        const earlier =
          opening === undefined ? [] : yield* readMessages(log, runId);
        const prompt = [
          ...(opening === undefined ? [] : [opening]),
          ...[...earlier, ...queued].flatMap((row) => [
            followUpText(row, now),
            ...('media' in row.content && row.content.media?.length
              ? [
                  '(This message had attachments, which are not passed to this agent.)',
                ]
              : []),
          ]),
        ].join('\n\n');
        const asked = queued
          .map(({ content }) => followUpDisplay(content))
          .join('\n\n');
        const built = yield* Effect.try({
          try: () => turnFor(prompt, asked, autoApproved),
          catch: (error) =>
            new LaunchRefused({
              message: `The agent "${name}" could not start a turn: ${toErrorMessage(error)}`,
            }),
        });
        yield* Deferred.succeed(turn, built);
        return queued.map(({ followUpId }) =>
          consumedRow(runId, followUpId, 'turn'),
        );
      }),
    });
    for (const row of queued) yield* logFollowUp(logger, row);
    return turnRun(
      cell.opened.activatedAt,
      runId,
      'agent',
      Deferred.await(turn),
      services,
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
  const approvals = yield* Approvals;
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
  )(yield* Effect.context<AgentRunServices>());
  const disabled = switchedOff(table, yield* AppState);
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
              toolName: name,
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
            !(asksApproval(tool) && !approvals.answerable) &&
            (tool.hostCapability === undefined ||
              host?.of(roots.storage).has(tool.hostCapability) === true),
          exposed: { name, description, inputSchema, call },
        };
      });
    }),
  ).pipe(Effect.map((groups) => groups.flat()));
  const tools: ExternalTurn['tools'] = Effect.gen(function* () {
    const off = yield* disabled;
    const missing = yield* ToolAvailability.missing(roots.workspace);
    const active = off.has(agent)
      ? []
      : entries.filter(
          ({ plugin, available }) =>
            !off.has(plugin.id) && !missing.has(plugin.id) && available(),
        );
    const definitions = active.map(({ exposed }) => exposed);
    const sections = yield* pluginSections(
      [...new Set(active.map(({ plugin }) => plugin))],
      { offered: definitions.map(({ name }) => name), config: roots.config },
    );
    return { definitions, instructions: Object.values(sections).join('\n') };
  }).pipe(Effect.provide(shared));
  // @effect-diagnostics-next-line returnEffectInGen:off -- each turn runs this effect for its offered tools
  return tools;
});
