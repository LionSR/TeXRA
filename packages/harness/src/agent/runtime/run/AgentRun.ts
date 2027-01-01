/**
 * The per-run service: everything one run owns, provided once at the
 * `executeAgent` boundary for the run's lifetime. The loop and the invoker
 * take it from context.
 */
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Scope,
  ScopedRef,
  Semaphore,
} from 'effect';

import type { ITool, ToolEnv } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@tools/toolServices';
import type { AgentTrace } from '@shared/session/agentTrace';
import type { LaunchRefused } from '@common/errors/agentErrors';
import type { StepToolInputs } from '@agent/runtime/agentToolResolution';
import {
  ModelAccess,
  type BoundModel,
} from '@agent/runtime/modelAccess/ModelAccess';
import { resolveChildRunConcurrencyBudget } from '@agent/runtime/childRunBudget';
import { SessionRoots } from '@platform/workspaceRoots';
import type { Secrets } from '@platform/secrets';
import type { PlanQuotas } from '@model/planQuotas';
import {
  type RunId,
  type AgentConfig,
  SCRIPT_TOOL_NAME,
} from '@shared/schemas';
import type { Registration } from '@agent/storage/runLifecycle';
import type { RegisterRunOptions } from '@shared/session/runFacts';
import { isBackgroundChild, takesMessages } from '@shared/session/runRowsShape';
import type { CellError, SessionLog } from '@shared/session/runHistory';
import { readRunBinding } from '@agent/storage/runOwnership';
import type { AppState, StateReadFailed } from '@shared/config/settings';
import type { CallFailure } from '@common/errors/agentErrors';
import type { Alongside } from '@shared/session/sessionEvents';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { buildTerminalTool } from '@agent/runtime/structuredOutput';
import type { ToolRegistry } from '@tools/toolTable';
import { ProjectTools, type OpenStep } from '../loop/step';
import { scriptCallOf, type ScriptCall } from '../programRun';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import type { HttpClient } from 'effect/http';

/** Model access over the session's roots, each binding in the environment of
 *  the run as it stands then. */
const runModelAccess = (runId: RunId) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { config } = yield* SessionRoots;
      const project = Context.pick(
        FileSystem.FileSystem,
        SessionRoots,
      )(yield* Effect.context<FileSystem.FileSystem | SessionRoots>());
      return ModelAccess.layer(
        config,
        Effect.provideContext((yield* RunRegistry).environment(runId), project),
      );
    }),
  );

/** How a launch enters its run's cell. */
interface LaunchEntry {
  /** A fresh run's `run.start` as its registration builds it, or a resumed
   *  run's as its rows hold it, less a parent the store no longer lists. Its
   *  `parent` is the edge this activation runs under. */
  readonly start: Registration['start'];
  readonly opening:
    | {
        readonly kind: 'register';
        readonly rows: Registration['rows'];
        readonly seed?: RegisterRunOptions['seed'];
      }
    | { readonly kind: 'activate' };
  /** Run `commit`, the batch that enters the run, uninterruptibly: the trace
   *  events held up to the first stream ride it (a resume's activation takes
   *  none), and the rest publish once it commits. */
  readonly enter: <A, E, R>(
    commit: (alongside: Alongside) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

/** What a launch resolved for its run (`openAgent`, `executeAgent.ts`), which
 *  the run's `AgentRun` carries whole. */
export interface RunLaunch {
  readonly runId: RunId;
  /** When this launch or resume of the run started (its opening). */
  readonly startedAt: number;
  readonly config: AgentConfig;
  readonly logger: AgentTrace;
  /** End this activation after its cycle. A background child can still
   *  resume on delivery of a later message. */
  readonly stopAfterCycle: boolean;
  /** Where the run and each of its tool calls work (`launchEnv`). */
  readonly env: ToolEnv;
  readonly entry: LaunchEntry;
}

/** Whether a later turn of the run reads what its calls send it in the
 *  background: a run that waits on after its cycle, or a background child
 *  that takes messages, which a reply resumes. An awaited child's call has
 *  returned by then, and a run that takes no message (a script's) reads
 *  none. */
export const takesReplies = ({
  stopAfterCycle,
  entry: { start },
}: Pick<RunLaunch, 'stopAfterCycle'> & {
  readonly entry: Pick<LaunchEntry, 'start'>;
}): boolean =>
  !stopAfterCycle || (isBackgroundChild(start.parent) && takesMessages(start));

export interface AgentRunShape extends RunLaunch {
  /** What each step resolves its tools from (`loop/step.ts`). */
  readonly toolInputs: Omit<StepToolInputs, 'hostCapabilities'>;
  /**
   * The run's current step, which each new one replaces. A background script
   * reads what its parent's step offered here.
   */
  readonly steps: ScopedRef.ScopedRef<OpenStep | null>;
  /**
   * The call a script's run makes, read once as the run is built, so its tools
   * and its code come from one read of a program's file; null for a run that
   * asks its model.
   */
  readonly script: ScriptCall | null;
  /**
   * The binding in force, this activation's resource (its route, socket,
   * ping fiber and uploads). A bind that fails or is interrupted leaves it as
   * it was. The model comes from the run state's newest `run.config`.
   */
  readonly model: ScopedRef.ScopedRef<BoundModel>;
  /**
   * The run's scope, closed when the run's layer is released. What the run
   * holds for its whole life (its plugins, its step, the binding in force) is
   * a child of it, and they close in parallel.
   */
  readonly scope: Scope.Scope;
  readonly onProgress?: SubagentProgressNotify;
  /**
   * The one bound on a run's parallel awaited calls, as an awaited child rides
   * its parent's slot in the session's budget (`ChildRunBudget`). One semaphore
   * per run: nested delegation cannot deadlock.
   */
  readonly awaitedCalls: Semaphore.Semaphore;
}

/**
 * Fires on progress of a child run, as the phrase its awaiting call shows
 * after the child's name: `started` once its opening is stored, and each
 * completed turn's tally.
 */
export type SubagentProgressNotify = (phrase: string) => Effect.Effect<void>;

export interface AgentRunLayerInput {
  /** Run-scoped tools added to the agent without mutating the default registry. */
  readonly tools?: readonly ITool<Error, PluginToolServices>[];
  readonly onProgress?: SubagentProgressNotify;
}

export class AgentRun extends Context.Service<AgentRun, AgentRunShape>()(
  '@texra-ai/worldline/agent/AgentRun',
) {
  /**
   * Build the run's service. A resumed run is on its newest `run.config`'s
   * model and backend.
   */
  static readonly layer = (
    launch: RunLaunch,
    input: AgentRunLayerInput,
  ): Layer.Layer<
    AgentRun | ModelAccess,
    CellError | LaunchRefused | StateReadFailed | CallFailure,
    | SessionLog
    | ProjectTools
    | ToolRegistry
    | SessionRoots
    | RunRegistry
    | HttpClient.HttpClient
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
    // A program read from a file is read from that file as it is now.
    | AppState
    | FileSystem.FileSystem
  > =>
    Layer.effect(
      AgentRun,
      Effect.gen(function* () {
        const { runId, logger, config } = launch;
        const roots = yield* SessionRoots;
        const scope = yield* Scope.fork(yield* Effect.scope, 'parallel');
        const script = yield* scriptCallOf(config, roots);
        // A run that declares no tools writes text only: the injected tools
        // stay out, and its turns get the model's whole output budget.
        const textOnly = script === null && config.tools.length === 0;
        const root = launch.entry.start.parent === null;
        const tools =
          script === null ? config.tools : [SCRIPT_TOOL_NAME, ...script.tools];
        // The MCP servers the declared tools name, held for the run's life.
        const held = yield* (yield* ProjectTools)
          .hold(tools, root)
          .pipe(Scope.provide(scope));
        for (const warning of held.warnings) yield* logger.warn(warning);
        const injects =
          script === null && !textOnly && config.toolScope !== 'declared';
        const toolInputs: AgentRunShape['toolInputs'] = {
          tools,
          // The model finishes a run with an output schema by calling its
          // terminal tool (`RunState.structured`).
          runTools: [
            ...(input.tools ?? []),
            ...(config.outputSchema
              ? [buildTerminalTool(config.outputSchema)]
              : []),
          ],
          injectTools: injects,
          injectInstalled: injects && (root || config.toolScope === 'topLevel'),
          held,
        };
        const { opening } = launch.entry;
        const backend =
          opening.kind === 'register'
            ? opening.seed?.binding?.backend
            : ((yield* readRunBinding(runId)).backend ?? undefined);
        // The ref masks its acquisition; a stop must still cut a bind in
        // progress.
        const model = yield* ScopedRef.fromAcquire(
          (yield* ModelAccess)
            .bind({ modelId: config.model, backend, textOnly })
            .pipe(Effect.interruptible),
        ).pipe(Scope.provide(scope));

        return {
          ...launch,
          toolInputs,
          steps: yield* ScopedRef.make<OpenStep | null>(() => null).pipe(
            Scope.provide(scope),
          ),
          script,
          model,
          scope,
          onProgress: input.onProgress,
          awaitedCalls: yield* Semaphore.make(
            resolveChildRunConcurrencyBudget(roots.config),
          ),
        };
      }),
    ).pipe(Layer.provideMerge(runModelAccess(launch.runId)));
}
