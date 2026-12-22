/**
 * The `ToolAvailability` process service: each workspace's last dependency
 * probe results, and the refresh that re-probes them.
 *
 * The tag lives apart from the probes (`toolAvailabilityLayer` in
 * `./toolAvailability`) because building those reaches the whole plugin
 * manifest: a module that only has to name the service, such as the tool
 * resolver, a composition root's type or a test harness's stand-in, loads
 * none of that graph.
 */
import { Context, Effect, type Scope, SubscriptionRef } from 'effect';

import type { ToolProbeInputs } from './toolProbes';
import type { ToolDependencyStatus } from '@shared/schemas';

/** Result of running a single external tool check. */
export interface ExternalToolCheckResult {
  readonly id: string;
  readonly status: ToolDependencyStatus;
  /** Short status label for the dashboard badge, when the default is too generic. */
  readonly statusLabel?: string;
  /** Human-readable explanation from the plugin's check, if any. */
  readonly statusDetail?: string;
}

/** Each workspace root's last results (`undefined` = no folder open); a root
 *  no probe has answered for yet is absent. */
export type AvailabilityResults = ReadonlyMap<
  string | undefined,
  readonly ExternalToolCheckResult[]
>;

/** The process's probes of each plugin's external tools, per workspace
 *  root: their last results, a refresh, and a hold that keeps a root's
 *  results for the caller's scope. */
export class ToolAvailability extends Context.Service<
  ToolAvailability,
  {
    /** Each workspace root's last results; a dashboard follows its changes. */
    readonly results: SubscriptionRef.SubscriptionRef<AvailabilityResults>;
    /**
     * Probe every plugin for `inputs`' workspace and publish the results:
     * the round after the one in flight for that root reads `inputs` (or
     * newer ones another caller asked with), and every caller asking while
     * it waits shares it. Each plugin's probe has its own deadline and
     * reports a failure as `unknown`, so this never fails.
     */
    readonly refresh: (
      inputs: ToolProbeInputs,
    ) => Effect.Effect<readonly ExternalToolCheckResult[]>;
    /**
     * Keep `roots`' results for the caller's scope and probe them now,
     * without waiting: a session holds its roots for its life, and a refresh
     * holds its root while it waits. Only a held root's results are kept, and
     * a root's are dropped when its last holder closes, so the map is bounded
     * by the open sessions and the refreshes in flight.
     */
    readonly hold: (
      roots: ToolProbeInputs,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()('@texra-ai/worldline/tools/ToolAvailability') {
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
