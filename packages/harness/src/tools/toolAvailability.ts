/**
 * The process's `ToolAvailability` service: whether the program each plugin
 * depends on is here, as each plugin's own probe (`Plugin.availability`)
 * last answered for each open workspace.
 *
 * A session holds its workspace, which probes it when it opens; the host's
 * triggers (a folder opened, the Re-check button) probe it again; the tool
 * resolver reads the last results and the Tools dashboard follows them. No
 * UI has to be open for a run to be offered what its workspace can run.
 *
 * Results are kept per workspace because a probe runs in the environment of
 * the session that opened it, where a project's `.env` counts (it can name
 * another `CODEX_HOME`).
 */

// Third-party imports
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  FileSystem,
  Hash,
  Layer,
  Option,
  Queue,
  RcMap,
  type Scope,
  SubscriptionRef,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import { logFailure, withLogChannel } from '@logger/effectLog';
import type { StateStore } from '@shared/config/settings';
import type { ToolDependencyStatus } from '@shared/schemas';
import { seedDisabledTools } from '@shared/state/disabledTools';
import type { Plugin } from '@tools/plugins';
import { ToolCatalog, ToolRegistry } from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { MachineEnvironmentReady } from '@utils/system/nodeWorkspace';

const CHANNEL = 'toolAvailability';

/**
 * Deadline on one plugin's probe. Without it, one stalled child process or
 * SDK import would hold every later round of its workspace and every caller
 * waiting on one. A probe that misses it reports `unknown`, like any other
 * probe failure.
 */
const PROBE_TIMEOUT = Duration.seconds(20);

/**
 * Seed the disabled-tool list for first-time users only, on every host and
 * in the agent package: every plugin of `plugins` whose switch starts `off`
 * (`seedDisabledTools` writes only an absent record). A recorded id that
 * names no plugin of `plugins` is kept: one composition's list is not every
 * list that shares the store, and an id no plugin has switches nothing.
 */
export const seedDisabledToolDefaults = Effect.fn('seedDisabledToolDefaults')(
  function* (state: StateStore, plugins: readonly Plugin[]) {
    const defaults = plugins
      .filter((plugin) => plugin.toggle === 'off')
      .map((plugin) => plugin.id);
    const seeded = yield* seedDisabledTools(state, defaults);
    if (!seeded) return;
    // Debug: the seed runs while a host's runtime builds, before the CLI's
    // platform silences its stderr diagnostics.
    yield* Effect.logDebug(
      `First install: plugins switched off by default: ${defaults.join(', ')}`,
    ).pipe(withLogChannel(CHANNEL));
  },
);

/** What the last probe of one plugin found. */
export interface ExternalToolCheckResult {
  /** The plugin's id. */
  readonly id: string;
  readonly status: ToolDependencyStatus;
  /** Short status label for the dashboard badge, when the default is too generic. */
  readonly statusLabel?: string;
  /** Human-readable explanation from the plugin's probe, if any. */
  readonly statusDetail?: string;
}

/** Each workspace folder's last results (`undefined` = no folder open); one
 *  no probe has answered for yet is absent. */
export type AvailabilityResults = ReadonlyMap<
  string | undefined,
  readonly ExternalToolCheckResult[]
>;

/** One held workspace, with the machine of whoever held it first. */
class Probed implements Equal.Equal {
  readonly workspace: string | undefined;
  readonly machine: Context.Context<
    FileSystem.FileSystem | ChildProcessSpawner
  >;
  constructor(
    workspace: string | undefined,
    machine: Context.Context<FileSystem.FileSystem | ChildProcessSpawner>,
  ) {
    this.workspace = workspace;
    this.machine = machine;
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof Probed && that.workspace === this.workspace;
  }

  [Hash.symbol](): number {
    return Hash.string(this.workspace ?? '');
  }
}

/** Someone waiting for a round that starts after they asked. */
type Asked = Deferred.Deferred<readonly ExternalToolCheckResult[]>;

const make = Effect.gen(function* () {
  const catalog = yield* ToolCatalog;
  const plugins = [...(yield* ToolRegistry).entries.values()];
  const results = yield* SubscriptionRef.make<AvailabilityResults>(new Map());

  /**
   * One plugin's probe. It runs with the plugin's own process services while
   * its layer is up (a language server roster, say) and never brings that
   * layer up, which could act. A failure or a defect (a probe that throws,
   * or a layer that failed to start) is this plugin's alone.
   */
  const probe = (
    { id, availability }: Plugin,
    machine: Context.Context<FileSystem.FileSystem | ChildProcessSpawner>,
  ): Effect.Effect<readonly ExternalToolCheckResult[]> => {
    if (availability === undefined) return Effect.succeed([]);
    const unknown = (error: unknown) =>
      logFailure(
        CHANNEL,
        `Availability probe failed for plugin ${id}`,
      )(error).pipe(
        Effect.as([
          {
            id,
            status: 'unknown' as const,
            statusDetail: `Availability check failed: ${toErrorMessage(error)}`,
          },
        ]),
      );
    return catalog.processServices(id).pipe(
      Effect.flatMap((own) =>
        availability.pipe(
          Effect.provideContext(
            Context.merge(machine, Option.getOrElse(own, Context.empty)),
          ),
        ),
      ),
      Effect.map(({ available, ...found }) => [
        {
          id,
          status: available ? 'available' : 'not-found',
          ...found,
        } as const,
      ]),
      Effect.scoped,
      Effect.timeout(PROBE_TIMEOUT),
      Effect.catch(unknown),
      Effect.catchDefect(unknown),
    );
  };

  /** One round of `workspace`: every plugin's probe, once this process has
   *  the person's environment, published. */
  const round = ({ workspace, machine }: Probed) =>
    Effect.flatten(MachineEnvironmentReady).pipe(
      Effect.andThen(
        Effect.forEach(plugins, (plugin) => probe(plugin, machine), {
          concurrency: 'unbounded',
        }),
      ),
      Effect.map((found) => found.flat()),
      Effect.tap((found) =>
        SubscriptionRef.update(results, (held) =>
          new Map(held).set(workspace, found),
        ),
      ),
    );

  // One worker per held workspace probes it a round at a time, each for
  // everyone who asked before it began. So an answer never predates the
  // question, and all who ask while a round runs share the one after it. The
  // last holder's release ends the round in flight and drops the results.
  const workspaces = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (probed: Probed) {
      const asked = yield* Queue.unbounded<Asked>();
      yield* Effect.addFinalizer(() =>
        Effect.andThen(
          Effect.flatMap(
            Queue.clear(asked),
            Effect.forEach(Deferred.interrupt),
          ),
          SubscriptionRef.update(results, (held) => {
            const kept = new Map(held);
            kept.delete(probed.workspace);
            return kept;
          }),
        ),
      );
      yield* Queue.takeAll(asked).pipe(
        Effect.flatMap((waiting) =>
          Effect.onExit(round(probed), (exit) =>
            Effect.forEach(waiting, (answer) => Deferred.done(answer, exit), {
              discard: true,
            }),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      return asked;
    }),
  });
  const ask = Effect.fnUntraced(function* (workspace: string | undefined) {
    const machine = Context.pick(
      FileSystem.FileSystem,
      ChildProcessSpawner,
    )(yield* Effect.context<FileSystem.FileSystem | ChildProcessSpawner>());
    const asked = yield* RcMap.get(workspaces, new Probed(workspace, machine));
    const answer = yield* Deferred.make<readonly ExternalToolCheckResult[]>();
    yield* Queue.offer(asked, answer);
    return answer;
  });

  return {
    /** Each workspace's last results; a dashboard follows its changes. */
    results,
    /**
     * Probe every plugin for `workspace` and publish the results. A round
     * already running is not the answer: the one after it is. Each probe
     * reports its own failure as `unknown`, so this never fails. The probes
     * run on the machine of the session that holds the workspace, else on
     * the caller's.
     */
    refresh: (workspace: string | undefined) =>
      Effect.scoped(Effect.flatMap(ask(workspace), Deferred.await)),
    /**
     * Keep `workspace`'s results for the caller's scope and probe it now,
     * without waiting. A session holds its workspace for its life, and a
     * refresh while it waits; nothing else keeps results, so the map is
     * bounded by the open sessions.
     */
    hold: (
      workspace: string | undefined,
    ): Effect.Effect<
      void,
      never,
      Scope.Scope | FileSystem.FileSystem | ChildProcessSpawner
    > => Effect.asVoid(ask(workspace)),
  };
});

/** The process's probes of the programs its plugins depend on. */
// @effect-diagnostics-next-line leakingRequirements:off -- a probe runs on its caller's machine, which can be another than this service's
export class ToolAvailability extends Context.Service<
  ToolAvailability,
  Effect.Success<typeof make>
>()('@texra-ai/worldline/tools/ToolAvailability') {
  /** The layer's scope owns every workspace's probes, so closing the runtime
   *  ends them. */
  static readonly layer = Layer.effect(ToolAvailability, make);

  /** The plugins whose dependency the last probe for `workspace` found
   *  missing. Before a probe has answered for it, nothing is withheld. */
  static readonly missing = (workspace: string | undefined) =>
    Effect.gen(function* () {
      const { results } = yield* ToolAvailability;
      const probed = (yield* SubscriptionRef.get(results)).get(workspace) ?? [];
      return new Set(
        probed.flatMap(({ id, status }) =>
          status === 'not-found' ? [id] : [],
        ),
      );
    });
}
