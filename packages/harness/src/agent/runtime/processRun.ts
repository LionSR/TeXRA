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
import { Effect, Exit, type Schema } from 'effect';
import type { PlanRoute } from '@texra-ai/llm';
import type { PlanUsageWindow } from '@texra-ai/llm/node';

import type { PlatformServices } from '@platform/processRuntime';
import type { PlanQuotas } from '@agent/runtime/modelAccess/planQuotas';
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
import { SessionRoots } from '@platform/rootedFs';
import type { StateReadFailed } from '@shared/config/settings';
import type { ToolContext, ToolEnv } from '@tools/core/ToolTypes';
import { registeredAgent } from '@tools/toolTable';
import type { AgentTrace } from '@agent/trace/AgentTrace';
import { TraceEmitter } from '@agent/trace/TraceEmitter';
import { classifyAgentError } from '@common/errors/sdkError/providerErrorFormat';
import {
  exitFailure,
  type AgentConfig,
  type CommitOrdinal,
  asToolError,
  type ToolError,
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
import type { LogWriteError } from '@shared/session/sessionLog';
import {
  type CellError,
  RunHistory,
  SessionLog,
} from '@shared/session/runHistory';
import { parseWorkingDirectory } from './AgentLaunchContext';
import { formatDelivery } from './deliveryEnvelope';
import { ProjectTools } from './loop/step';
import { inRunSession } from './RunCall';
import { workAutoApproved } from './requests';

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
  /** The run's model string, as its configuration names it. */
  readonly model: string;
  /** The run's last report as stored (its `run.report`), null before its
   *  first turn ended: where the agent reads the thread it continues. */
  readonly previous: string | null;
  /** Whether the run's work runs unasked (`workAutoApproved`). */
  readonly autoApproved: boolean;
  /** Where the run works, as a tool's call reads it. */
  readonly env: ToolEnv;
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

/** What a process run's opening answers: its trace and its turn. */
interface OpenedProcess {
  readonly logger: TraceEmitter;
  readonly turn: ProcessTurn;
}

/**
 * The run's terminal, from every exit of its turn (a stop landing
 * mid-turn included): the end every run program commits (`commitEnd`),
 * on the verdict every run program reads (`endVerdict`). The end's transaction delivers the report; one that
 * never wrote fails the fiber, its terminal fact gone.
 */
const endProcessChild = Effect.fnUntraced(
  function* (
    runId: RunId,
    { turn }: OpenedProcess,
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
    } = endingOf(turn, exit, verdict.thrown);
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
  },
  (ended, _runId, { logger }) =>
    Effect.ensuring(
      ended,
      Effect.sync(() => logger.close()),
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
  turn: ProcessTurn,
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
    report: turn.reportError(thrown),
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
        const log = yield* SessionLog;
        yield* registerRun(runId, launch.config, {
          identity: launch.identity,
          takesFollowUps: false,
          parent,
          description: launch.description,
        });
        const logger = new TraceEmitter((event) => log.publish(runId, event));
        const turn = launch.turn({ logger, runId });
        return openedRun(runId, turn.run, (exit) =>
          endProcessChild(runId, { logger, turn }, exit),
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
    const roots = yield* SessionRoots;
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
    // The external agent supplies its own tools. Hold only its plugin's
    // layers until the turn ends, even if its switch changes meanwhile.
    const services = yield* (yield* ProjectTools).services(registered.owner);
    const workingDirectory = yield* Effect.fromResult(
      parseWorkingDirectory(config.workingDirectory),
    );
    const logger = new TraceEmitter((event) => log.publish(runId, event));
    let activation: CommitOrdinal;
    let prompt: string;
    if (entry.kind === 'fresh') {
      activation = yield* registerRun(runId, config, {
        ...entry.registration,
        identity: {
          kind: 'agent',
          agent: config.label,
          tool: `${registered.owner.id}:${name}`,
        },
        takesFollowUps: true,
      });
      prompt = config.instruction;
    } else {
      const cell = yield* (yield* RunHistory).open(runId, {
        activation: () => Effect.void,
      });
      activation = cell.opened.activatedAt;
      // The messages leave the queue before the turn that answers them
      // starts: a crash mid-turn does not send them twice.
      const queued = yield* log.transact((append) =>
        Effect.gen(function* () {
          const messages = (yield* log.inbox(runId)).followUps;
          yield* append(
            messages.map(({ followUpId }) =>
              consumedRow(runId, followUpId, 'turn'),
            ),
          );
          return messages;
        }),
      );
      prompt = queued
        .map(({ content }) =>
          'delivery' in content
            ? formatDelivery(content.delivery)
            : (content.media ?? []).length > 0
              ? `${content.text}\n\n(This message had attachments, which are not passed to this agent.)`
              : content.text,
        )
        .join('\n\n');
    }
    const turn = registered.agent.turn({
      logger,
      runId,
      prompt,
      model: config.model,
      previous: entry.kind === 'resume' ? entry.previous : null,
      autoApproved: yield* workAutoApproved(runId),
      env: {
        roots,
        workingDirectory,
        cwd: workingDirectory ?? roots.workspace,
      },
    });
    const opened = {
      logger,
      turn: { ...turn, run: Effect.provide(turn.run, services) },
    };
    return openedRun(activation, opened.turn.run, (exit) =>
      endProcessChild(runId, opened, exit),
    );
  });
