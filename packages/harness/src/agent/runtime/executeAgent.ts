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
import {
  type RegistrationError,
  registrationRows,
} from '@agent/storage/runLifecycle';
import type { AgentError } from '@common/errors/agentErrors';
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
  type ToolError,
} from '@shared/schemas';
import type { RegisterRunOptions } from '@shared/session/runFacts';
import type { RunRows } from '@shared/session/runRowsShape';
import { SessionLog } from '@shared/session/runHistory';
import type { UnfoldedDraft } from '@shared/session/sessionEvents';
import { parseWorkingDirectory } from '@tools/pathResolution';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

import { endRun } from './AgentRunLifecycle';
import { ChildRunBudget } from './childRunBudget';
import {
  type LoopError,
  type OpeningError,
  openToolUse,
  runToolUse,
} from './loop/runLoop'; // oxlint-disable-line import/no-cycle
import type { ProgramNotRegistered } from './programRun';
import { ProjectTools } from './loop/step';
import { modelInvokerLayer } from './ModelInvoker';
import { agentRunLayer, type RunLaunch } from './run/AgentRun';
import { LabelsRootRuns, withSessionDescription } from './sessionDescription';
import { type AgentRunServices, type Launch, LaunchKeys } from './runRegistry';
import type { RunReport } from './runReport';
import type { PreparedAgentDefinition } from './AgentLaunchContext';

const CHANNEL = 'executeAgent';

/** Options for {@link executeAgent}. */
export interface ExecuteAgentOptions {
  /** How the run is entered: fresh, with the registration its opening
   *  batch commits (the run is born with its opening or not at all), or
   *  resumed, from the facts its resume read: its parent as its rows hold
   *  it (less one the store no longer lists) and its `run.start`. What the
   *  run is and whether it takes messages follow from its config and its
   *  place, so a launch site's registration leaves them out. */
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
        readonly parentId: RunId | undefined;
        readonly start: RunRows['start'];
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
 * How a launch enters its run (`LaunchEntry`), its trace held until then:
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
  const { entry } = options;
  const asked = entry.kind === 'fresh' ? entry.registration : null;
  const parent =
    (entry.kind === 'fresh' ? asked?.parent?.id : entry.parentId) ?? null;
  // A resumed run's `run.start`: whether its parent's call awaits it, and
  // whether its launch let it take input.
  const start = entry.kind === 'resume' ? entry.start : null;
  // Whether the parent's call awaits the child: a fresh run's
  // registration says; a resumed run's rows do.
  const awaited =
    asked !== null
      ? asked.parent?.call?.awaited === true
      : (start?.parent?.call?.awaited ?? false);
  // Whether the run ends after one cycle, decided once: every child does
  // (a message to it is a resume), a script's run (its call is its only
  // turn), a root its caller asks to, and a root launched to run once,
  // which no message may reach, whoever resumes it.
  const stopAfterCycle =
    parent !== null ||
    runsScript(config) ||
    options.stopAfterCycle === true ||
    start?.takesFollowUps === false;
  const registration =
    asked === null
      ? null
      : yield* registrationRows(runId, config, {
          ...asked,
          identity: identityOf(config),
          // A child takes a message as its resume; a one-shot root none.
          takesFollowUps: !stopAfterCycle || parent !== null,
        });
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
    const alongside = Effect.sync((): readonly UnfoldedDraft[] => {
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
  return {
    logger,
    stopAfterCycle,
    entry: {
      parent,
      awaited,
      fresh: registration === null ? null : { registration, seed: asked?.seed },
      enter,
    },
  };
});

/**
 * Resolve the context of a run accepted for launch: a fresh one, which its
 * opening registers, or a resume. Interruptible: every acquisition finishes
 * atomically inside its own `acquireRelease`, so an interruption lands
 * between steps and the scope's finalizers release whatever was acquired.
 */
const buildAgentLaunchContext = Effect.fn('buildAgentLaunchContext')(function* (
  definition: PreparedAgentDefinition,
  runId: RunId,
  options: ExecuteAgentOptions,
) {
  const { config } = definition;
  // The run's working directory is decided here, once: absolute or absent.
  // Every tool call of the run carries it as `ToolContext.env.workingDirectory`
  // and trusts it rather than re-validating.
  const workingDirectory = yield* Effect.fromResult(
    parseWorkingDirectory(config.workingDirectory),
  );

  const {
    logger: agentLogger,
    stopAfterCycle,
    entry,
  } = yield* enterRun(definition, runId, options);

  const launch: RunLaunch = {
    runId,
    startedAt: yield* Clock.currentTimeMillis,
    workingDirectory,
    config,
    toolPolicy: { stopAfterCycle },
    logger: agentLogger,
    entry,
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
  const launch = yield* buildAgentLaunchContext(definition, runId, options);
  // Said as the launch opens, before the model binds: a host's e2e reads
  // the service's log for it, and a launch refused for want of a key
  // still names the run it was asked for.
  if (launch.entry.fresh !== null)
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
          modelConfig: definition.modelConfig,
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
  const { parent, awaited } = launch.entry;
  // A root its launcher titled keeps that title.
  const titled = launch.entry.fresh?.registration.rows.some(
    (row) => row.type === 'run.description',
  );
  const labelled = parent === null && !titled && (yield* LabelsRootRuns);
  const flow = runToolUse(opening).pipe(Effect.provide(services));
  const budgeted =
    parent === null || awaited
      ? flow
      : Effect.flatMap(ChildRunBudget, (budget) => budget.withPermits(1)(flow));
  // A labelled run is a root, so its flow takes no budget permit.
  return yield* labelled
    ? budgeted.pipe(
        withSessionDescription(runId, config, launch.entry.fresh === null),
      )
    : budgeted;
});

/** `effect` with `table` as its `ToolRegistry`. */
const onTable =
  (table: ToolTable) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, ToolRegistry, table);

/** Why an agent run fails past its launch's own preparation: its
 *  registration, its working directory, its per-run layer (a program not
 *  registered, a model that cannot bind), its opening, its loop, or the
 *  root failure its end raises. */
export type AgentRunError =
  | RegistrationError
  | ToolError
  | ProgramNotRegistered
  | OpeningError
  | LoopError
  | AgentError;

/**
 * The agent run program, fresh or resumed, as the registry runs it on the
 * run's own fiber (`RunRegistry.start`): `prepare` (the launch's own
 * decision: a root's model and definition, a resume's refusal), then the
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
  E | AgentRunError,
  RunReport,
  void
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
