/**
 * The run program, fresh or resumed, as one fiber runs it under the run's
 * id (`RunRegistry.start`): the opening (the run's resources, in the
 * fiber's scope, and its entry rows, its trace held until then), which
 * answers the commit of that batch to the launcher; the loop with the
 * per-run layer; and the one terminal (`endRun`, `AgentRunLifecycle`). A
 * root launch reaches it through `rootRun` (`session.start`), a resume
 * through `resumeRun`, and a child's launch through `startChildRun`
 * (`delegation/childLaunch.ts`).
 */
import { Clock, ConfigProvider, Effect, Layer, Record } from 'effect';

import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { registrationRows } from '@agent/storage/runLifecycle';
import { TraceEmitter } from '@agent/trace/TraceEmitter';
import { runEventDraft } from '@agent/trace/TraceEmitter';
import { withLogChannel } from '@logger/effectLog';
import type { AgentEvent } from '@shared/session/agentEvent';
import {
  backgroundScriptOf,
  runsScript,
  type AgentConfig,
  type RunId,
  type RunIdentity,
  type SubagentProgressNotify,
} from '@shared/schemas';
import type { RegisterRunOptions } from '@shared/session/runFacts';
import type { RunRows } from '@shared/session/runRowsShape';
import { SessionRoots } from '@platform/rootedFs';
import { SessionLog } from '@shared/session/runHistory';
import type { NonStateDraft } from '@shared/session/sessionEvents';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

import { endRun } from './AgentRunLifecycle';
import { ChildRunBudget } from './childRunBudget';
import { type LoopError, openToolUse, runToolUse } from './loop/runLoop'; // oxlint-disable-line import/no-cycle
import { ProjectTools } from './loop/step';
import { modelInvokerLayer } from './ModelInvoker';
import { agentRunLayer, type RunLaunch } from './run/AgentRun';
import { LabelsRootRuns, withSessionDescription } from './sessionDescription';
import { type AgentRunServices, type Launch, LaunchKeys } from './runRegistry';
import type { RunReport } from './runReport';
import {
  parseWorkingDirectory,
  type PreparedAgentDefinition,
} from './AgentLaunchContext';

const CHANNEL = 'executeAgent';

/** Options for {@link executeAgent}. */
export interface ExecuteAgentOptions {
  /** How the run is entered: fresh, with the registration its opening
   *  batch commits (the run is born with its opening or not at all), or
   *  resumed, from the `run.start` its resume read, less a parent the
   *  store no longer lists. What the run is and whether it takes messages
   *  follow from its config and its place, so a launch site's
   *  registration leaves them out. */
  readonly entry:
    | {
        readonly kind: 'fresh';
        readonly registration: Omit<
          RegisterRunOptions,
          'takesFollowUps' | 'identity'
        >;
      }
    | {
        readonly kind: 'resume';
        readonly start: NonNullable<RunRows['start']>;
      };
  /** Run-scoped tools added to the agent without mutating the default registry. */
  readonly tools?: readonly ITool<Error, PluginToolServices>[];
  /** Fires on meaningful progress: plan changes and tool call milestones. */
  readonly onProgress?: SubagentProgressNotify;
  /** The caller asks a root to end after one model/tool cycle instead of
   *  waiting for input (a launch that is not interactive). A child, a
   *  script and a root launched to run once end after it whatever this
   *  says. */
  readonly stopAfterCycle?: boolean;
}

/** What a run this program drives is (`run.start.identity`), read from its
 *  config: a background script's run is that script, any other the agent
 *  its label names. A process run, which this program does not drive,
 *  names its own at its launch. */
const identityOf = (config: AgentConfig): RunIdentity => {
  const script = backgroundScriptOf(config);
  return script === null
    ? { kind: 'agent', agent: config.label }
    : { kind: 'script', title: script.title };
};

/**
 * The launch of a run accepted to open (`RunLaunch`), fresh (its opening
 * registers it) or resumed: its working directory, whether it ends after
 * one cycle, and how it enters (`LaunchEntry`), its trace held until then:
 * the opening's batch carries it up to its first stream (the prompt line and
 * the run's stage commit with the opening), the rest is published once that
 * finished. One that never enters drops it. A run that exists is refused.
 */
const enterRun = Effect.fn('enterRun')(function* (
  definition: PreparedAgentDefinition,
  runId: RunId,
  options: ExecuteAgentOptions,
) {
  const log = yield* SessionLog;
  const { config } = definition;
  // The run's working directory is decided here, once: absolute or absent,
  // and with it the directory the run works in. Every tool call of the run
  // carries both on its `ToolContext.env` and trusts them rather than
  // re-validating.
  const workingDirectory = yield* Effect.fromResult(
    parseWorkingDirectory(config.workingDirectory),
  );
  const cwd = workingDirectory ?? (yield* SessionRoots).workspace;
  const { entry } = options;
  // A script's run (its call is its only turn) and a root its caller asks
  // to end after one cycle.
  const oneShot = runsScript(config) || options.stopAfterCycle === true;
  // The run's `run.start` and how it opens: a fresh run's registration (a
  // child takes a message as its resume, a one-shot root none), or a
  // resume's activation of the start its rows hold.
  const entered: Pick<RunLaunch['entry'], 'start' | 'opening'> =
    entry.kind === 'resume'
      ? { start: entry.start, opening: { kind: 'activate' } }
      : yield* Effect.map(
          registrationRows(runId, config, {
            ...entry.registration,
            identity: identityOf(config),
            takesFollowUps: entry.registration.parent !== undefined || !oneShot,
          }),
          ({ rows, start }): Pick<RunLaunch['entry'], 'start' | 'opening'> => ({
            start,
            opening: { kind: 'register', rows, seed: entry.registration.seed },
          }),
        );
  // Whether the run ends after one cycle, decided once: every child does
  // (a message to it is a resume), a one-shot run, and a root launched to
  // run once, which no message may reach, whoever resumes it.
  const stopAfterCycle =
    entered.start.parent !== null || oneShot || !entered.start.takesFollowUps;
  let held: AgentEvent[] | null = [];
  const publish = (event: AgentEvent) => log.publish(runId, event);
  const buffer = (event: AgentEvent) =>
    held === null ? publish(event) : held.push(event);
  const logger = yield* Effect.acquireRelease(
    Effect.sync(() => new TraceEmitter(buffer)),
    (trace) => Effect.sync(() => trace.close()),
  );
  const enter: RunLaunch['entry']['enter'] = (commit) => {
    // How many held events the batch took, counted as its job reads them.
    let carried = 0;
    const alongside = Effect.sync((): readonly NonStateDraft[] => {
      const events = held ?? [];
      carried = events.findIndex((e) => e.type.startsWith('stream.'));
      if (carried < 0) carried = events.length;
      return events
        .slice(0, carried)
        .flatMap((e) => runEventDraft(runId, e) ?? []);
    });
    return commit(alongside).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          held?.slice(carried).forEach(publish);
          held = null;
        }),
      ),
      Effect.uninterruptible,
    );
  };
  const launch: RunLaunch = {
    runId,
    startedAt: yield* Clock.currentTimeMillis,
    workingDirectory,
    cwd,
    config,
    toolPolicy: { stopAfterCycle },
    logger,
    entry: { ...entered, enter },
  };
  return launch;
});

/**
 * `effect` in the run's environment with the launch's keys in it
 * (`LaunchKeys`, which the registry carries onto the run's fiber): the
 * project's `.env` first, then the keys, then this process's, for the
 * model binding (`ModelAccess`, which captures the config provider where
 * its layer is built) and for what a child process inherits
 * (`ProjectEnvironment`). Without keys, the environment as it is.
 */
const withLaunchKeys = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.service(LaunchKeys), (apiKeys) => {
    if (Record.isEmptyRecord(apiKeys)) return effect;
    return Effect.flatMap(ProjectEnvironment, (project) => {
      const variables = { ...apiKeys, ...project };
      return effect.pipe(
        Effect.provideService(ProjectEnvironment, variables),
        Effect.updateService(ConfigProvider.ConfigProvider, (ambient) =>
          ConfigProvider.orElse(
            ConfigProvider.fromEnvRecord(variables),
            ambient,
          ),
        ),
      );
    });
  });

/** What a launch hands the agent run before it opens: the definition it
 *  resolved and the options it runs with. */
export interface AgentLaunch {
  readonly definition: PreparedAgentDefinition;
  readonly options: ExecuteAgentOptions;
}

/**
 * The opening of an agent run, on the run's own fiber: it resolves the
 * run's context and its per-run layer (its `AgentRun` and the invoker,
 * over the session's services the fiber carries) into the fiber's scope,
 * and commits the run's entry (a fresh run registers with its opening,
 * `options.entry`; a resume activates the run its rows hold), so a
 * launch that fails before the run exists fails here with no run behind
 * it. Interruptible: every acquisition finishes atomically inside its own
 * `acquireRelease`, so an interruption lands between steps and the scope's
 * finalizers release whatever was acquired.
 */
const openAgent = Effect.fn('executeAgent.open')(function* (
  { definition, options }: AgentLaunch,
  runId: RunId,
) {
  const launch = yield* enterRun(definition, runId, options);
  // Said as the launch opens, before the model binds: a host's e2e reads
  // the service's log for it, and a launch refused for want of a key
  // still names the run it was asked for.
  if (launch.entry.opening.kind === 'register')
    yield* Effect.logInfo(`Starting run (runId: ${runId})`).pipe(
      Effect.annotateLogs({
        data: {
          agent: launch.config.label,
          model: launch.config.model,
          input: launch.config.inputFiles[0] ?? '(none)',
        },
      }),
      withLogChannel(CHANNEL),
    );
  const services = yield* Layer.build(
    modelInvokerLayer().pipe(
      Layer.provideMerge(
        agentRunLayer(launch, {
          tools: options.tools,
          onProgress: options.onProgress,
        }),
      ),
    ),
  );
  const opening = yield* openToolUse().pipe(Effect.provide(services));
  return {
    activation: opening.activation,
    launch,
    services,
    opening,
  };
});

/** What an agent run's opening answered: the commit of its entry batch
 *  (`activation`), which its launcher holds, and what the run goes on
 *  with. */
type OpenedAgent = Effect.Success<ReturnType<typeof openAgent>>;

/**
 * The run over its opening: the loop with the per-run layer. A root run of
 * a session that labels its runs gets its description beside the run
 * (`withSessionDescription`); a resumed run whose process died before its
 * description was written gets one now. A background child runs under the
 * session's child-run budget; an awaited one rides its parent's turn, a
 * root takes none. The permit is taken inside the run, whose every exit
 * reaches the terminal: a stop that lands while the run waits for one
 * still ends it. The host's stop is this fiber's interruption
 * (`RunRegistry.stop`), which reaches the loop's provider work directly;
 * the requests this run left open are cancelled in its end's transaction
 * (`cancelRequestRows`).
 */
const runAgent = Effect.fn('executeAgent.run')(function* ({
  launch,
  services,
  opening,
}: OpenedAgent) {
  const { runId, config } = launch;
  const { start, opening: entered } = launch.entry;
  const { parent } = start;
  // A root its launcher titled keeps that title.
  const titled =
    entered.kind === 'register' &&
    entered.rows.some((row) => row.type === 'run.description');
  const labelled = parent === null && !titled && (yield* LabelsRootRuns);
  const flow = runToolUse(opening).pipe(Effect.provide(services));
  const budgeted =
    parent === null || parent.call?.awaited === true
      ? flow
      : Effect.flatMap(ChildRunBudget, (budget) => budget.withPermits(1)(flow));
  // A labelled run is a root, so its flow takes no budget permit.
  return yield* labelled
    ? budgeted.pipe(
        withSessionDescription(runId, config, entered.kind === 'activate'),
      )
    : budgeted;
});

/** `effect` with `table` as its `ToolRegistry`. */
const onTable =
  (table: ToolTable) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, ToolRegistry, table);

/** Why an agent run's opening fails past its launch's own preparation:
 *  its registration, its working directory, its per-run layer (a program
 *  not registered, a model that cannot bind), or its opening batch. What
 *  its launcher is told; a failure of its loop ends the run, not the
 *  launch. */
export type AgentOpeningError = Effect.Error<ReturnType<typeof openAgent>>;

/**
 * The agent run program, fresh or resumed, as the registry runs it on the
 * run's own fiber (`RunRegistry.start`): `prepare` (the launch's own
 * decision: a root's model and definition, a resume's rejection), then the
 * opening, the loop, and the run's one terminal (`endRun`), which every way
 * the loop exits reaches exactly once. All of it in the launch's keys.
 * Callers read the outcome and output from its committed end. Root
 * launches use `rootRun`, resumes `resumeRun`, a child's launch
 * `startChildRun`. The run reads the plugin table as its launch found it
 * (`ToolRegistry`: the listed plugins and the native ones loaded then),
 * and each of its steps the table that step read. A launch `parent`'s call
 * makes (a child's, or a child's resume by its open call) takes the table
 * its parent's step read and published; any other reads the installed
 * plugins, as no step of this run or another read them for it.
 */
export const executeAgent = <E extends Error>(
  runId: RunId,
  parent: RunId | null,
  prepare: Effect.Effect<AgentLaunch, E, AgentRunServices>,
): Launch<
  OpenedAgent & { readonly table: ToolTable },
  E | AgentOpeningError,
  RunReport,
  LoopError
> => ({
  open: Effect.gen(function* () {
    const tools = yield* ProjectTools;
    const table = yield* parent === null ? tools.table : tools.published;
    const opened = yield* Effect.flatMap(prepare, (launch) =>
      withLaunchKeys(openAgent(launch, runId)),
    ).pipe(onTable(table));
    return { ...opened, table };
  }),
  run: (opened) => withLaunchKeys(runAgent(opened)).pipe(onTable(opened.table)),
  end: (opened, exit) =>
    withLaunchKeys(endRun(opened.launch, exit)).pipe(onTable(opened.table)),
});
