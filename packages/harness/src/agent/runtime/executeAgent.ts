/**
 * The run program, fresh or resumed, as one fiber runs it under the run's
 * id (`RunRegistry.start`): the opening (the run's resources, in the
 * fiber's scope, and its entry rows, its trace held until then), which
 * answers the commit of that batch to the launcher; the loop with the
 * per-run layer; and the one terminal (`endRun`, `AgentRunLifecycle`). A
 * root launch reaches it through `rootRun` (`session.start`), a resume
 * through `resumeRun`, and a child through `startChild` or `awaitChild`
 * (`delegation/childLaunch.ts`).
 */
import { Clock, ConfigProvider, Effect, Layer, Record, Ref } from 'effect';

import { registrationRows, type EndError } from '@agent/storage/runLifecycle';
import { openTrace, runEventDraft } from '@shared/session/agentTrace';
import { withLogChannel } from '@logger/effectLog';
import type { StoredAgentEvent } from '@shared/session/agentEvent';
import {
  backgroundScriptOf,
  runsScript,
  type AgentConfig,
  type CommitOrdinal,
  type RunId,
  type RunIdentity,
} from '@shared/schemas';
import type { RegisterRunOptions } from '@shared/session/runFacts';
import {
  endsAfterCycle,
  isBackgroundChild,
  type RunRows,
} from '@shared/session/runRowsShape';
import { SessionLog } from '@shared/session/runHistory';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

import { endRun } from './AgentRunLifecycle';
import { ChildRunBudget } from './childRunBudget';
import { type LoopError, openToolUse, runToolUse } from './loop/runLoop';
import { endLeftoverChildren } from './leftoverChildren';
import { ProjectTools } from './loop/step';
import { ModelInvoker } from './ModelInvoker';
import {
  AgentRun,
  type AgentRunLayerInput,
  type RunLaunch,
} from './run/AgentRun';
import { rewriteDraft } from './run/draftRewrite';
import { LabelsRootRuns, withSessionDescription } from './sessionDescription';
import { type Launch, LaunchKeys, openedRun } from './runRegistry';
import { launchEnv, validateLaunch } from './AgentLaunchContext';

const CHANNEL = 'executeAgent';

/** Options for {@link executeAgent}. */
export interface ExecuteAgentOptions extends AgentRunLayerInput {
  /** How the run is entered: fresh, with the registration its opening
   *  batch commits (the run is born with its opening or not at all), or
   *  resumed, from the `run.start` its resume read, less a parent the
   *  store no longer lists. What the run is and whether it takes messages
   *  follow from its config and its place, so a launch site's
   *  registration leaves them out. A child's launch names it (`nameChild`). */
  readonly entry:
    | {
        readonly kind: 'fresh';
        readonly registration: Omit<
          RegisterRunOptions,
          'takesFollowUps' | 'identity'
        > & { readonly name?: string };
      }
    | {
        readonly kind: 'resume';
        readonly start: NonNullable<RunRows['start']>;
      };
  /** The caller asks a root to end after one model/tool cycle instead of
   *  waiting for input (a launch that is not interactive). A child, a
   *  script and a root launched to run once end after it whatever this
   *  says. */
  readonly stopAfterCycle?: boolean;
}

/** What a run this program drives is (`run.start.identity`), read from its
 *  config: a background script's run is that script, any other an agent,
 *  under the name its launch gave it or else its label. A process run, which
 *  this program does not drive, names its own at its launch. */
const identityOf = (
  config: AgentConfig,
  name: string = config.label,
): RunIdentity => {
  const script = backgroundScriptOf(config);
  return script === null
    ? { kind: 'agent', agent: name }
    : { kind: 'script', title: script.title };
};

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

/** A resumed run's start: the call that awaited its first activation has
 *  answered, so this one takes a permit and can receive replies. */
const notAwaited = (
  start: RunLaunch['entry']['start'],
): RunLaunch['entry']['start'] =>
  start.parent?.call == null
    ? start
    : {
        ...start,
        parent: {
          ...start.parent,
          call: { ...start.parent.call, awaited: false },
        },
      };

/**
 * The opening of an agent run, on the run's own fiber: its launch
 * (`RunLaunch`), fresh (its opening registers it; a run that exists is
 * refused) or resumed, its per-run layer (its `AgentRun` and the invoker,
 * over the session's services the fiber carries) built into the fiber's
 * scope, and the commit of its entry, so a launch that fails before the
 * run exists fails here with no run behind it. Its trace is held until
 * the run enters: the opening's batch carries it up to its first stream
 * (the prompt line and the run's stage commit with the opening), the rest
 * is published once that finished; one that never enters drops it.
 * Interruptible: every acquisition finishes atomically inside its own
 * `acquireRelease`, so an interruption lands between steps and the scope's
 * finalizers release whatever was acquired.
 */
const openAgent = Effect.fn('executeAgent.open')(function* (
  runId: RunId,
  config: AgentConfig,
  options: ExecuteAgentOptions,
) {
  yield* validateLaunch(config);
  const log = yield* SessionLog;
  const env = yield* launchEnv(config);
  const { entry } = options;
  // A script's run (its call is its only turn) and a root its caller asks
  // to end after one cycle.
  const oneShot = runsScript(config) || options.stopAfterCycle === true;
  // A child agent can resume for a message. A script has no turn to read
  // one, even when it runs on behalf of a parent.
  const entered: Pick<RunLaunch['entry'], 'start' | 'opening'> =
    entry.kind === 'resume'
      ? { start: notAwaited(entry.start), opening: { kind: 'activate' } }
      : yield* Effect.map(
          registrationRows(runId, {
            ...entry.registration,
            identity: identityOf(config, entry.registration.name),
            takesFollowUps: !oneShot,
          }),
          ({ rows, start }): Pick<RunLaunch['entry'], 'start' | 'opening'> => ({
            start,
            opening: { kind: 'register', rows, seed: entry.registration.seed },
          }),
        );
  // Whether the run ends after one cycle: as its start says
  // (`endsAfterCycle`), and when its caller asks.
  const stopAfterCycle =
    options.stopAfterCycle === true || endsAfterCycle(entered.start);
  // What the run says before its opening commits, held for that batch; null
  // from then on.
  const held = yield* Ref.make<readonly StoredAgentEvent[] | null>([]);
  const publish = (event: StoredAgentEvent) => log.publish(runId, event);
  const logger = yield* openTrace((event) =>
    Effect.flatten(
      Ref.modify(held, (waiting) =>
        waiting === null
          ? [publish(event), null]
          : [Effect.void, [...waiting, event]],
      ),
    ),
  );
  const enter: RunLaunch['entry']['enter'] = (commit) =>
    Effect.gen(function* () {
      // How many the batch took: an event said while it is applied comes
      // after it.
      let carried = 0;
      const entered = yield* commit(
        Effect.map(Ref.get(held), (events) => {
          carried = events?.length ?? 0;
          return (events ?? []).map((event) => runEventDraft(runId, event));
        }),
      );
      const said = (yield* Ref.getAndSet(held, null)) ?? [];
      yield* Effect.forEach(said.slice(carried), publish, { discard: true });
      return entered;
    }).pipe(Effect.uninterruptible);
  const launch: RunLaunch = {
    runId,
    startedAt: yield* Clock.currentTimeMillis,
    env,
    config,
    stopAfterCycle,
    logger,
    entry: { ...entered, enter },
  };
  // Said as the launch opens, before the model binds: a launch refused for
  // want of a key still names the run it was asked for.
  if (launch.entry.opening.kind === 'register')
    yield* Effect.logDebug(`Starting run (runId: ${runId})`).pipe(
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
    ModelInvoker.layer().pipe(
      Layer.provideMerge(AgentRun.layer(launch, options)),
    ),
  );
  const opening = yield* openToolUse().pipe(Effect.provide(services));
  return { launch, services, opening };
});

/** What an agent run's opening answered: the commit of its entry batch
 *  (`opening.activation`), which its launcher holds, and what the run goes
 *  on with. */
type OpenedAgent = Effect.Success<ReturnType<typeof openAgent>>;

/**
 * The run over its opening: the loop with the per-run layer. A root run of
 * a session that labels its runs and has no title yet gets its
 * description beside the run (`withSessionDescription`). A background child runs under the
 * session's child-run budget; an awaited one rides its parent's turn, a
 * root takes none. The permit is taken inside the run, whose every exit
 * reaches the terminal: a stop that lands while the run waits for one
 * still ends it. The host's stop is this fiber's interruption
 * (`RunRegistry.stop`), which reaches the loop's provider work directly
 * and the calls waiting on a person, whose requests leave the view with
 * them.
 */
const runAgent = Effect.fn('executeAgent.run')(function* ({
  launch,
  services,
  opening,
}: OpenedAgent) {
  const { runId, config } = launch;
  const { start, opening: entered } = launch.entry;
  const { parent } = start;
  const labelled = parent === null && (yield* LabelsRootRuns);
  const loop = runToolUse(opening);
  const flow = (
    entered.kind === 'activate'
      ? Effect.andThen(endLeftoverChildren(), loop)
      : loop
  ).pipe(Effect.provide(services));
  const budgeted = isBackgroundChild(parent)
    ? Effect.flatMap(ChildRunBudget, (budget) => budget.withPermits(1)(flow))
    : flow;
  // A labelled run is a root, so its flow takes no budget permit.
  return yield* labelled
    ? budgeted.pipe(withSessionDescription(runId, config))
    : budgeted;
});

/** `effect` with `table` as its `ToolRegistry`. */
const onTable =
  (table: ToolTable) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, ToolRegistry, table);

/** A launch can fail while checking the configuration, registering,
 *  acquiring resources or committing the opening. The loop reports any
 *  later failure on the run's end. */
export type AgentOpeningError = Effect.Error<ReturnType<typeof openAgent>>;

/** A fresh or resumed agent opens on its own fiber. Its configuration
 *  is checked against the same plugin table it starts with. Each step
 *  reads its current tools, and every exit reaches `endRun` once. */
export const executeAgent = (
  runId: RunId,
  config: AgentConfig,
  options: ExecuteAgentOptions,
): Launch<CommitOrdinal, AgentOpeningError, LoopError | EndError> =>
  Effect.gen(function* () {
    const table = yield* (yield* ProjectTools).table;
    const opened = yield* withLaunchKeys(
      openAgent(runId, config, options),
    ).pipe(onTable(table));
    const { activation, cell, followUps } = opened.opening;
    return openedRun(
      activation,
      withLaunchKeys(runAgent(opened)).pipe(onTable(table)),
      // The loop has gone, and its controls with it: nobody asks a switch of
      // its reader any more.
      (exit) =>
        withLaunchKeys(
          Effect.flatMap(followUps.reader.askedModel, (model) =>
            endRun(opened.launch, exit, model),
          ),
        ).pipe(onTable(table)),
      {
        ...followUps.controls,
        rewriteDraft: (text) =>
          Effect.provide(rewriteDraft(cell, text), opened.services),
      },
    );
  });
