/**
 * The run program, fresh or resumed, as one fiber runs it under the run's
 * id (`RunRegistry.start`): the opening, which answers the commit of its
 * entry batch to the launcher; the loop with the per-run layer; and the one
 * terminal (`endRun`, `AgentRunLifecycle`).
 */
import { Clock, Effect, Layer, Ref } from 'effect';

import { registrationRows, type EndError } from '@agent/storage/runLifecycle';
import { openTrace, runEventDraft } from '@shared/session/agentTrace';
import { RouteUnavailable } from '@common/errors/agentErrors';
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

import { endRun } from './AgentRunLifecycle';
import { ChildRunBudget } from './childRunBudget';
import { type LoopError, openToolUse, runToolUse } from './loop/runLoop';
import { endLeftoverChildren } from './leftoverChildren';
import { ProjectTools } from './loop/step';
import { ModelInvoker } from './ModelInvoker';
import {
  AgentRun,
  type RunLaunch,
  type SubagentProgressNotify,
} from './run/AgentRun';
import { LabelsRootRuns, withSessionDescription } from './sessionDescription';
import { type Launch, openedRun, RunRegistry } from './runRegistry';
import { launchEnv, validateLaunch } from './AgentLaunchContext';

const CHANNEL = 'executeAgent';

/** Options for {@link executeAgent}. */
export interface ExecuteAgentOptions {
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
  readonly onProgress?: SubagentProgressNotify;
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
 * The opening of an agent run, on the run's own fiber: its launch, its
 * per-run layer built into the fiber's scope, and the commit of its entry,
 * so a launch that fails before the run exists fails here with no run
 * behind it. Its trace is held until the run enters: the opening's batch
 * carries it, and one that never enters drops it.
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
  // A child agent can resume for a message. A script has no turn to read
  // one, even when it runs on behalf of a parent.
  const oneShot = runsScript(config) || options.stopAfterCycle === true;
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
      Layer.provideMerge(AgentRun.layer(launch, options.onProgress)),
    ),
  );
  const opening = yield* openToolUse().pipe(Effect.provide(services));
  return { launch, services, opening };
});

/**
 * The run over its opening: the loop with the per-run layer. A root run of
 * a session that labels its runs gets its description beside the run
 * (`withSessionDescription`). A background child runs under the session's
 * child-run budget; an awaited one rides its parent's turn, a root takes
 * none. The permit is taken inside the run, so a stop that lands while the
 * run waits for one still ends it.
 */
const runAgent = Effect.fn('executeAgent.run')(function* ({
  launch,
  services,
  opening,
}: Effect.Success<ReturnType<typeof openAgent>>) {
  const { runId, config } = launch;
  const { start, opening: entered } = launch.entry;
  const loop = runToolUse(opening);
  const flow = (
    entered.kind === 'activate'
      ? Effect.andThen(endLeftoverChildren(), loop)
      : loop
  ).pipe(Effect.provide(services));
  if (isBackgroundChild(start.parent))
    return yield* (yield* ChildRunBudget).withPermits(1)(flow);
  return yield* start.parent === null && (yield* LabelsRootRuns)
    ? flow.pipe(withSessionDescription(runId, config))
    : flow;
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
    // What the run's tools and the processes it starts read, as the run
    // launches. Its model bindings read it anew (`AgentRun.layer`).
    const environment = yield* Effect.mapError(
      (yield* RunRegistry).environment(runId),
      RouteUnavailable.of,
    );
    const inRun = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(onTable(table), Effect.provideContext(environment));
    const opened = yield* inRun(openAgent(runId, config, options));
    const { activation, followUps } = opened.opening;
    return openedRun(
      activation,
      inRun(runAgent(opened)),
      // The loop has gone, and its controls with it: nobody asks a switch of
      // its reader any more.
      (exit) =>
        inRun(
          Effect.flatMap(followUps.reader.askedModel, (model) =>
            endRun(opened.launch, exit, model),
          ),
        ),
      followUps.reader,
    );
  });
