/**
 * One session's services, built by one scoped program over the root's
 * graph (`sessionLayer.ts` builds that graph and holds the session in its
 * map): the store, the view, the project's side, the inbox, the
 * presentation host, the approvals, the child-run budget,
 * the runs, whose fork captures every service built before them, and the
 * host's command handler. Acquired in that order; the scope releases
 * them in reverse, so the runs go first and the publisher's doors last.
 */
import {
  Cause,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Scope,
  Semaphore,
} from 'effect';
import * as path from 'node:path';

import { Inbox, runMessages } from '@agent/followUp/Inbox';
import { stopRunsAtCap } from '@agent/runtime/spendCap';
import {
  ChildRunBudget,
  resolveChildRunConcurrencyBudget,
} from '@agent/runtime/childRunBudget';
import {
  Interactions,
  presentAgentFailure,
} from '@agent/runtime/HostInteractions';
import { HistoryQuery } from '@agent/runtime/historyQuery/HistoryQuery';
import { sessionApprovals } from '@agent/runtime/runGrants';
import { ProjectTools } from '@agent/runtime/loop/step';
import { PeerSessions } from '@agent/runtime/peerSessions';
import { makeRunHistory } from '@agent/runtime/makeRunHistory';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import type { RunServices } from '@tools/toolServices';
import { SESSION_CLOSE_DEADLINE_MS } from '@agent/runtime/sessionEventsLayer';
import { logFailure } from '@logger/effectLog';
import { emitAppSignal } from '@shared/appSignals';
import { SessionRoots } from '@platform/workspaceRoots';
import type { RunId } from '@shared/schemas';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import {
  Approvals,
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { SessionEvents } from '@shared/session/sessionEvents';
import { ToolCatalogOwner } from '@tools/liveTools';
import { ToolAvailability } from '@tools/toolAvailability';
import type { ProjectMachine } from './projectMachine';
import { resumeForInput } from './resumeRun';
import { SessionRequests } from './SessionRequests';
import { makeSessionStore } from './sessionStore';
import { sweepLeftoverRuns } from './sweepLeftoverRuns';

const CHANNEL = 'sessionOwners';

/** How a root's session is opened. A later open of the same root gets the
 *  session already there, and must ask for the same store: one that
 *  differs fails with `SessionOptionsConflict`. What `answeredFromView`
 *  says is read only by the open that builds the session. */
export interface OpenOptions {
  /** Keep the session's history in the root's SQLite store (under
   *  `roots.storage`, the store every host keeps), so a later process
   *  reopens it and resumes its runs. Absent, the store is in memory and
   *  ends with the session. */
  readonly persistent?: boolean;
  /**
   * True when a person is present to answer the runs' requests from the
   * view (`request.decide`), as in an editor window. Absent or false,
   * nobody can answer until a host with an `approve` handler attaches
   * ({@link Session.attach}), so every request is denied. A session
   * resumes nothing at open either way: a run a closed or crashed process
   * left unfinished is listed as interrupted and continues on a resume.
   */
  readonly answeredFromView?: boolean;
  /**
   * Where the project's files are and its commands run, when not on this
   * machine: a container, a virtual machine, a file system in a database.
   * Each session can have its own. The runs' file tools, commands, hooks,
   * instructions, `.env` and project skills all go there, and the plugins'
   * probes look for their programs there. Absent, the project is on this
   * machine.
   *
   * What the host keeps stays here, whatever folder holds it: run history,
   * the agents' notes, saved outputs and its skills. The file tools reach
   * those; a command there does not. MCP servers and agents outside the
   * harness run here too.
   *
   * It is built with the session and released when that closes. It cannot
   * fail to build: one that is out of reach fails the call that needs it.
   * A command names the working directory and variables it would have here,
   * and the shell of a POSIX machine (`/bin/sh`). Only the open that builds
   * the session reads this, and `roots.storage` says which session that is:
   * two machines whose folders have one path need a `storage` each.
   */
  readonly machine?: ProjectMachine;
}

/**
 * What opening a session supplies (`openSession`): the caller's options as
 * it gave them, and the roots it opened. The event layer is the session's
 * own, built per workspace root, so a separately injected event layer could
 * not silently drop a session's facts onto one nobody reads.
 */
export interface SessionHandleInit extends OpenOptions {
  /** The workspace this session works on: the opener is the one caller that
   *  knows which project it opened. */
  readonly roots: WorkspaceRoots;
}

/** Interrupt every run of `session` and wait for their fibers to exit
 *  within the close budget. Nothing is written for them: each is left as
 *  its rows stand. Answers the ids of the runs still live past the budget. */
export const stopSessionRuns = (
  session: Context.Context<SessionServices>,
): Effect.Effect<readonly RunId[]> =>
  Effect.gen(function* () {
    const runs = Context.get(session, RunRegistry);
    yield* runs.interruptAll;
    yield* runs
      .awaitDrained()
      .pipe(
        Effect.interruptible,
        Effect.timeoutOption(SESSION_CLOSE_DEADLINE_MS),
      );
    return runs.heldIds();
  });

/**
 * The services of one root over its graph, one scoped program. The entry's
 * scope is the session's one lifetime (`closeSession` and disposal close
 * it): what is acquired later is released earlier, so the runs are
 * disposed before the host, the session's publisher closes
 * after the runs' fibers published their last rows, and the readers of its
 * tails, acquired first, live until the end.
 */
export const sessionOwnersLayer = (
  open: SessionHandleInit,
): Layer.Layer<
  SessionServices | SessionRequests,
  DatabaseReadFailed,
  | Database
  | SessionEvents
  | SessionViewAccess
  | ToolCatalogOwner
  | PeerSessions
  | RunServices
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const { roots } = open;
      // The readers' scope, closed last so the teardown publishes and
      // finishes while the tails and the view live.
      const consumers = yield* Scope.fork(yield* Scope.Scope);
      // The session's one publisher, and the store: its doors past the log.
      const events = yield* SessionEvents;
      const { log, present, removeRun, collectPending } =
        yield* makeSessionStore(roots.storage);
      const view = yield* SessionViewAccess;
      // The publisher closes after the runs' fibers published their last
      // rows.
      yield* Effect.addFinalizer(() => events.close);
      // The project's side: its tools, its history store and its roots.
      const tools = yield* (yield* ToolCatalogOwner).session;
      const history = yield* HistoryQuery.make.pipe(
        Effect.provideService(SessionLog, log),
      );
      const project = Context.make(SessionLog, log).pipe(
        Context.add(SessionViewAccess, view),
        Context.add(ProjectTools, tools),
        Context.add(HistoryQuery, history),
        Context.add(SessionRoots, roots),
        Context.add(FileSystem.FileSystem, yield* FileSystem.FileSystem),
        Context.add(PeerSessions, yield* PeerSessions),
      );

      // The session's presentation host, disposed after the runs.
      const interactions = yield* Interactions.make(
        open.answeredFromView !== true,
      );
      // What this process knows that the rows cannot say, which the view
      // reads: the requests waiting here (the approvals'), and the runs held
      // here with their pending retries (the registry's).
      const approvals = yield* sessionApprovals((requests) =>
        events.setLocal(() => ({ requests: requests() })),
      ).pipe(Effect.provide(project));
      // The child-run budget, sized from the setting at open.
      const budget = yield* Semaphore.make(
        resolveChildRunConcurrencyBudget(roots.config),
      );
      // The runs. Their history and their inbox ask the registry about a
      // run, so it comes before them and reads the finished session only as
      // a run starts.
      const built = yield* Deferred.make<Context.Context<SessionServices>>();
      const runs = yield* RunRegistry.make({
        services: Deferred.await(built),
        removeRun,
      }).pipe(Effect.provide(project));
      const session = project.pipe(
        Context.add(Interactions, interactions),
        Context.add(Approvals, approvals),
        Context.add(ChildRunBudget, budget),
        Context.add(RunRegistry, runs),
        Context.add(Inbox, runMessages(log, runs)),
        Context.add(
          RunHistory,
          makeRunHistory(log, (id) =>
            Effect.flatMap(runs.closing, (closing) =>
              closing
                ? Effect.succeed(true)
                : (runs.get(id)?.stopping ?? Effect.succeed(false)),
            ),
          ),
        ),
      );
      yield* Deferred.succeed(built, session);
      yield* resumeForInput.pipe(Effect.provide(session), Effect.forkScoped);

      // What reads the session as it runs: the tails' readers (in the
      // readers' scope), the leftover-run sweep, the deletion pass at open,
      // and the dependency probes, held for its life and probed beside the
      // open (the gate withholds nothing until they answer).
      // Workspace edits and failures of root runs are announced even
      // when the task runs in the service and no window follows it.
      yield* present(
        Effect.fnUntraced(function* (notice) {
          const { runId } = notice;
          if (notice.edits) {
            // An edit names its file as its call resolved it: relative to
            // the run's working directory when it has one and to the project
            // otherwise, absolute outside both.
            const base = view.run(runId)?.workingDirectory ?? roots.workspace;
            const absolutePaths = notice.edits.flatMap(({ path: edited }) =>
              path.isAbsolute(edited)
                ? [edited]
                : base === undefined
                  ? []
                  : [path.join(base, edited)],
            );
            if (absolutePaths.length > 0)
              yield* emitAppSignal('workspaceFilesWritten', {
                absolutePaths,
              });
          } else if (
            !events.closed() &&
            // A child reports its failure to its launcher. The view already
            // holds the launch edge for this batch.
            view.run(runId)?.launch == null
          ) {
            const error = notice.error;
            yield* Effect.suspend(() =>
              presentAgentFailure(interactions, error),
            ).pipe(
              Effect.catchCause((cause) =>
                logFailure(
                  CHANNEL,
                  'Terminal result presentation threw',
                )(Cause.squash(cause)),
              ),
            );
          }
        }),
      ).pipe(
        Effect.catch((error) =>
          logFailure(
            CHANNEL,
            'The presenter could not read the committed rows it fell behind; it stops',
          )(error).pipe(
            Effect.andThen(
              interactions.emit('requestShowError', {
                message: `Could not read the rows this session wrote (${error.message}), so a finished run may not be announced and changed files may not refresh until the project is opened again.`,
              }),
            ),
          ),
        ),
        Effect.forkIn(consumers),
      );
      yield* sweepLeftoverRuns.pipe(Effect.provide(session), Effect.forkScoped);
      yield* stopRunsAtCap.pipe(Effect.provide(session), Effect.forkScoped);
      yield* Effect.forkScoped(collectPending);
      yield* (yield* ToolAvailability).hold(roots.workspace);
      const requests = yield* SessionRequests.make(session);
      // The view reads the store on a fiber of its own: who opens the
      // session finds the stored runs in it.
      yield* view.reader.applied(events.head());
      return Context.add(session, SessionRequests, requests);
    }),
  );
