/**
 * What a {@link LocalSession} reads over its owner's handle, in the public
 * vocabulary: its view (levels, a view reader's inputs, a cold read, the
 * display rows), one run's committed records, the runs this process holds,
 * the user's run listing and its deletion, and the notices it presents. No
 * row type the run history keeps private and no store facet leaves here.
 */
import { Array as Arr, Context, Effect, Result } from 'effect';

import { Interactions } from '@agent/runtime/HostInteractions';
import { SessionRequests } from '@agent/runtime/requests';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { RouteUnavailable } from '@common/errors/agentErrors';
import type { LiveRun, RunsShape } from '@agent/runtime/runs';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  continuationOf,
  deriveContinuation,
} from '@agent/storage/continuation';
import { listRuns } from '@agent/storage/runListing';
import { agentConfigOf, getRunRecords } from '@agent/storage/runOwnership';
import {
  listRunWorkspaceFiles,
  readRecordedWorkspaceFiles,
} from '@agent/storage/runWorkspaceFiles';
import { SessionRoots } from '@platform/rootedFs';
import type { RunId } from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { readCompletedRunConversation } from '@agent/storage/completedRunArchive';
import { assembleTrace } from '@agent/storage/traceAssembler';

import type { LocalSession } from './sessions.js';

/** What this process holds of one run ({@link LocalSession.held}): a launch
 *  of it in flight here; a run with none has no record. */
export interface HeldRun {
  readonly runId: RunId;
  /** Resolves once every owner of it here has left. */
  readonly drained: Effect.Effect<void>;
  /** Why its running loop would refuse to switch to `model`; undefined
   *  when it would not, or when no loop of it runs here. */
  readonly modelSwitchDisabledReason: (
    model: string,
  ) => Effect.Effect<string | undefined, RouteUnavailable>;
}

const heldRun = (run: LiveRun): HeldRun => ({
  runId: run.runId,
  drained: Effect.asVoid(run.drained),
  modelSwitchDisabledReason: (model) =>
    run.controls?.modelSwitchDisabledReason(model) ?? Effect.undefined,
});

/** The runs `runs` holds here: one, or all. */
function heldRuns(runs: RunsShape): LocalSession['held'] {
  function held(runId: RunId): HeldRun | undefined;
  function held(): readonly HeldRun[];
  function held(runId?: RunId): HeldRun | undefined | readonly HeldRun[] {
    if (runId === undefined) return runs.get().map(heldRun);
    const run = runs.get(runId);
    return run && heldRun(run);
  }
  return held;
}

/**
 * Delete what `target` names among the runs the store lists, each by its
 * `run.delete` request: a run held here is left as is, and the removal's
 * transaction refuses one whose start changed since its acceptance.
 */
const deleteRuns =
  (session: Context.Context<SessionServices>): LocalSession['deleteRuns'] =>
  (target) =>
    Effect.gen(function* () {
      // The listing read cold once: each run it still holds, and the view
      // every one of their requests gates on.
      const listed = yield* Context.get(session, SessionViewAccess).read([]);
      const named = [...listed.runs.keys()].filter(
        (runId) => target === 'all' || runId === target,
      );
      const requests = Context.get(session, SessionRequests);
      const [deleted, rejected] = yield* Effect.partition(named, (runId) =>
        requests.request({ kind: 'run.delete', runId }, listed).pipe(
          Effect.provide(session),
          Effect.as(runId),
          Effect.mapError((error) => ({ runId, error })),
        ),
      );
      // A live run may be refused by the registry or have no delete action.
      const [active, failed] = Arr.partition(rejected, (entry) =>
        entry.error._tag === 'RunActive' || entry.error._tag === 'Rejected'
          ? Result.succeed(entry.runId)
          : Result.fail(entry),
      );
      return { deleted, active, failed };
    });

/** The members of the {@link LocalSession} over `session` (its owners'
 *  services) that read it. */
export function sessionReads(
  session: Context.Context<SessionServices>,
): Pick<
  LocalSession,
  | 'storeMovedAside'
  | 'view'
  | 'records'
  | 'listRuns'
  | 'held'
  | 'deleteRuns'
  | 'emit'
  | 'drained'
> {
  const view = Context.get(session, SessionViewAccess);
  const log = Context.get(session, SessionLog);
  const interactions = Context.get(session, Interactions);
  /** Reads over this session's services. */
  const read = <A, E>(effect: Effect.Effect<A, E, SessionServices>) =>
    Effect.provide(effect, session);
  return {
    storeMovedAside: log.movedAside,
    view: {
      current: view.current,
      changes: view.changes,
      subscribe: view.subscribe,
      watch: view.inputs,
      read: view.read,
      head: log.now,
      events: log.tail,
    },
    records: (runId) => {
      const stored = getRunRecords(runId);
      return {
        readSetup: Effect.map(log.facts(runId), (facts) =>
          facts?.start == null
            ? null
            : {
                config: agentConfigOf(facts),
                launchedAt: facts.start.at,
                takesFollowUps: facts.start.takesFollowUps,
                description: facts.title?.description ?? null,
                outcome: facts.end?.outcome ?? null,
                continues: continuationOf(facts).kind === 'checkpoint',
              },
        ),
        readReport: read(stored.readReport()),
        readRunEnd: read(stored.readRunEnd()),
        readWorkspaceFiles: readRecordedWorkspaceFiles(runId).pipe(
          Effect.flatMap(([root, paths]) => listRunWorkspaceFiles(root, paths)),
          read,
        ),
        readSkills: read(stored.readSkills()),
        readContinues: Effect.map(
          read(deriveContinuation(runId)),
          (decision) => decision.kind === 'checkpoint',
        ),
        readConversation: read(
          readCompletedRunConversation(
            runId,
            Context.get(session, SessionRoots),
          ),
        ),
        readTrace: read(assembleTrace(runId)),
      };
    },
    listRuns: read(listRuns()),
    held: heldRuns(Context.get(session, RunRegistry)),
    deleteRuns: deleteRuns(session),
    emit: interactions.emit,
    drained: log.drained,
  };
}
