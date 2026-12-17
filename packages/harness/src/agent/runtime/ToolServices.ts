import { Context, Effect, Option, type Scope } from 'effect';
import type { CallRequests, ToolContext } from '@tools/core/ToolTypes';
import { Inbox, type RunInbox } from '@agent/followUp/Inbox';
import { readRunEnd } from '@agent/storage/runOwnership';
import {
  launchProcessChild,
  type ProcessChildLaunch,
} from '@agent/runtime/processRun';
import type { PlatformServices } from '@platform/processRuntime';
import type { StorageFs, WorkspaceFs } from '@platform/rootedFs';
import { type RunEnd, type RunId } from '@shared/schemas';
import {
  Approvals,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { childOf } from '@shared/session/runFacts';
import type { ToolAvailability } from '@tools/toolAvailabilityService';
import type { ToolRegistry } from '@tools/toolTable';

import { Interactions } from './HostInteractions';
import { inRunSession, RunCall } from './RunCall';
import { openRequest, workAutoApproved } from './requests';
import type { PlanQuotas } from './modelAccess/planQuotas';
import type { SessionServices } from './rootLaunch';

/**
 * What a run's program requires of the process: the platform services every
 * process serves, the plugin table its offered tools are
 * rebuilt from, each workspace's last dependency probe and what is known of
 * each plan's quota. The composition's tool catalog (`ToolCatalog`) is not among
 * them: no run names it.
 */
export type RunServices =
  | PlatformServices
  | PlanQuotas
  | ToolRegistry
  | ToolAvailability;

/** The services the runtime supplies to a tool's call, a plugin's and a
 *  built-in's alike: the process's, the rooted filesystems of the session
 *  the call works in, the call (`ToolContext`, the run included) and its
 *  child-launch door (`ChildRuns`). A tool takes `WorkspaceFs` from context
 *  instead of resolving a static against whichever roots its fiber happens
 *  to carry. A plugin's tool reads the door and never the session's own
 *  services or the call's place in its run (`RunCall`), which only the
 *  harness's built-ins reach (`inRunSession`). */
export type PluginToolServices =
  | RunServices
  | ToolContext
  | ChildRuns
  | WorkspaceFs
  | StorageFs
  | Scope.Scope;

/**
 * A plugin tool's one door to the session's runs. It launches an external
 * process as a child of its call's run and returns the child's run id.
 * The launch is outside the child-run budget. A tool can also send
 * input and read the result of a run of this session by id.
 */
export interface ChildRunsShape {
  readonly launchProcess: (
    launch: ProcessChildLaunch,
  ) => Effect.Effect<RunId, Error, ToolContext>;
  /** The run's input: what a tool sends it. */
  readonly inbox: (runId: RunId) => Effect.Effect<RunInbox, Error>;
  /** Its records: whether the store still lists it, and its terminal
   *  result (null before it ends). */
  readonly records: (runId: RunId) => {
    readonly exists: Effect.Effect<boolean, Error>;
    readonly end: Effect.Effect<RunEnd | null, Error>;
  };
  /** Whether the launching run's work runs unasked (the Auto-approve policy,
   *  or an all-agent-work grant on it or an ancestor), read on each call,
   *  since a grant may land mid-run: what a child's own sandbox or
   *  permissions follow. */
  readonly autoApproved: Effect.Effect<boolean, Error>;
}

/** What a plugin's tool can ask of the session in its own call. */
export class ChildRuns extends Context.Service<ChildRuns, ChildRunsShape>()(
  '@texra-ai/worldline/agent/ChildRuns',
) {}

/** Calls in a response share a run and a session. A hook's answer and a
 * child's parent card belong to the individual call that uses them. */
export const toolServices = Effect.fnUntraced(function* (runId: RunId) {
  const session = Context.pick(
    SessionLog,
    SessionViewAccess,
    Approvals,
    Inbox,
    Interactions,
  )(yield* Effect.context<SessionServices>());
  const log = Context.get(session, SessionLog);
  const inbox = Context.get(session, Inbox);
  const requests: CallRequests = {
    // Hooks belong to the calling tool, even when a script runs calls concurrently.
    open: (payload, opening) =>
      Effect.gen(function* () {
        const call = yield* Effect.serviceOption(RunCall);
        return yield* openRequest(runId, payload, {
          ...opening,
          hook: Option.getOrUndefined(call)?.hook,
        });
      }).pipe(Effect.provide(session)),
    present: Context.get(session, Interactions).emit,
  };
  const children: ChildRunsShape = {
    launchProcess: (launch) =>
      inRunSession((call) => launchProcessChild(childOf(call, false), launch)),
    inbox: (id) =>
      Effect.succeed<RunInbox>({
        send: (item) => Effect.provide(inbox.submit(id, item), session),
      }),
    records: (id) => {
      const facts = log.facts(id);
      return {
        exists: Effect.map(facts, (held) => held !== null),
        end: Effect.provide(Effect.flatMap(facts, readRunEnd), session),
      };
    },
    autoApproved: Effect.provide(workAutoApproved(runId), session),
  };
  return { requests, children };
});
