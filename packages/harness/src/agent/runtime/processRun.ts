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
import { Context, Effect, Exit } from 'effect';

import type { PlatformServices } from '@platform/processRuntime';
import { commitEnd, endVerdict } from '@agent/runtime/AgentRunLifecycle';
import {
  RunRegistry,
  type AgentRunServices,
  type Launch,
  type LaunchRejection,
} from '@agent/runtime/runRegistry';
import {
  activationRows,
  type EndError,
  registerRun,
  type RegistrationError,
} from '@agent/storage/runLifecycle';
import { Inbox } from '@agent/followUp/Inbox';
import { LaunchRefused } from '@common/errors/agentErrors';
import { SessionRoots } from '@platform/rootedFs';
import type { StateReadFailed } from '@shared/config/settings';
import type { ToolEnv } from '@tools/core/ToolTypes';
import { readDisabledTools } from '@shared/state/disabledTools';
import type { AgentTrace } from '@agent/trace/AgentTrace';
import { TraceEmitter } from '@agent/trace/TraceEmitter';
import { classifyAgentError } from './agentErrorClassification';
import {
  exitFailure,
  type AgentConfig,
  type CommitOrdinal,
  type ToolError,
  generateRunId,
  runEndErrorMessage,
  RUN_OUTCOME,
  type ChildRunDelivery,
  type ProcessExit,
  type RunEnd,
  type RunId,
  type RunIdentity,
  type RunRecord,
} from '@shared/schemas';
import { consumedRow, type RegisterRunOptions } from '@shared/session/runFacts';
import type { LogWriteError } from '@shared/session/sessionLog';
import {
  Approvals,
  type CellError,
  RunHistory,
  SessionLog,
} from '@shared/session/runHistory';
import { parseWorkingDirectory } from './AgentLaunchContext';
import { formatDelivery } from './deliveryEnvelope';
import { ProjectTools } from './loop/step';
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
  readonly env: Pick<ToolEnv, 'roots' | 'workingDirectory' | 'cwd'>;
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
}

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
    } = endingOf(turn, exit, verdict.thrown);
    yield* commitEnd({
      runId,
      outcome: verdict.outcome,
      error: error ?? verdict.lost,
      ...(processExit !== undefined && { exit: processExit }),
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
export const launchProcessChild = Effect.fn('launchProcessChild')(function* (
  parent: NonNullable<RegisterRunOptions['parent']>,
  launch: ProcessChildLaunch,
): Effect.fn.Return<
  RunId,
  RegistrationError | CellError | LaunchRejection,
  AgentRunServices
> {
  const runId = generateRunId();
  const log = yield* SessionLog;
  const open = Effect.gen(function* () {
    yield* registerRun(runId, launch.config, {
      identity: launch.identity,
      takesFollowUps: false,
      parent,
      description: launch.description,
    });
    const logger = new TraceEmitter((event) => log.publish(runId, event));
    const turn = launch.turn({ logger, runId });
    return { logger, turn } satisfies OpenedProcess;
  });
  yield* (yield* RunRegistry).start(runId, {
    open,
    run: ({ turn }) => turn.run,
    end: (opened, exit) => endProcessChild(runId, opened, exit),
  });
  return runId;
});

/** How an external agent's conversation is entered: started, with what its
 *  registration records beside its identity, or resumed for the messages
 *  queued on it, on the thread its last report names. */
export type ExternalEntry = {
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
 * The run program of an external agent's own conversation, fresh or
 * resumed, as the registry runs it on the run's fiber: `prepare` (the
 * launch's own decision), the opening, which holds the agent's plugin for
 * the run and commits its registration or activation, the agent's one turn,
 * and the end every process run commits. One lifecycle is one turn: a
 * message sent meanwhile stays queued, and the run is woken for it as its
 * fiber leaves.
 */
export const externalAgentRun = <E extends Error>(
  runId: RunId,
  prepare: Effect.Effect<ExternalEntry, E, AgentRunServices>,
): Launch<
  OpenedProcess & { readonly activation: CommitOrdinal },
  | E
  | RegistrationError
  | CellError
  | LogWriteError
  | LaunchRefused
  | StateReadFailed
  | ToolError,
  ProcessReport,
  Error
> => ({
  open: Effect.gen(function* () {
    const entry = yield* prepare;
    const { agent, config } = entry;
    const log = yield* SessionLog;
    const roots = yield* SessionRoots;
    // The agent's plugin, on as the switches stand, held for the run.
    const pinned = yield* (yield* ProjectTools).pin(
      readDisabledTools(roots.globalState),
    );
    // A conversation stays with the plugin that started it: its start
    // records the plugin beside the name, and only that plugin resumes it.
    const cut = entry.kind === 'resume' ? agent.lastIndexOf(':') : -1;
    const name = agent.slice(cut + 1);
    const owner = pinned.plugins.find(
      ({ id, externalAgents }) =>
        (cut < 0 || id === agent.slice(0, cut)) &&
        externalAgents !== undefined &&
        Object.hasOwn(externalAgents, name),
    );
    const registered = owner?.externalAgents?.[name];
    if (owner === undefined || registered === undefined)
      return yield* new LaunchRefused({
        message:
          cut < 0
            ? `No plugin that is on runs the agent "${name}". Turn its plugin on in the settings.`
            : `This task runs on the agent "${name}" of the plugin "${agent.slice(0, cut)}", which is not on. Turn it on in the settings; the task answers what is queued at its next message.`,
      });
    const services = yield* pinned.services(new Set([owner.id]));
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
          tool: `${owner.id}:${name}`,
        },
        takesFollowUps: true,
      });
      prompt = config.instruction;
    } else {
      // The activation's rows are read in its publisher job, outside this
      // fiber.
      const owners = Context.pick(
        SessionLog,
        Approvals,
      )(yield* Effect.context<SessionLog | Approvals>());
      const cell = yield* (yield* RunHistory).open(runId, {
        activation: () =>
          activationRows(runId, config).pipe(Effect.provide(owners)),
      });
      activation = cell.opened.commit;
      // The messages leave the queue before the turn that answers them
      // starts: a crash mid-turn does not send them twice.
      const inbox = yield* Inbox;
      const queued = yield* log.transact((append) =>
        Effect.gen(function* () {
          const messages = (yield* inbox.read(runId)).followUps;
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
    const turn = registered.turn({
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
    return {
      activation,
      logger,
      turn: { ...turn, run: Effect.provide(turn.run, services) },
    };
  }),
  run: ({ turn }) => turn.run,
  end: (opened, exit) => endProcessChild(runId, opened, exit),
});
