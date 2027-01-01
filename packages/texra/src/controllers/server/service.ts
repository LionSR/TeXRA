/**
 * The service's procedures over the sessions it holds. Each handler answers
 * from the session of the project it names, opened on first use through
 * the service's {@link ServiceProjects}; a task it starts or resumes is a
 * run of that session, on its own fiber, so a client that disconnects never
 * stops it. The service streams the inputs each client requests directly
 * from the session.
 */

import {
  Cause,
  Effect,
  Iterable,
  Number as Num,
  type Scope,
  Stream,
  Struct,
  SubscriptionRef,
} from 'effect';
import type { RpcGroup } from 'effect/rpc';

import {
  type RunReference,
  type LocalSession,
  type Run,
  Sessions,
} from '@texra-ai/worldline';
import {
  generateRunId,
  runViewOf,
  RUN_RECORDS,
  type RunId,
  toErrorMessage,
  Rejected,
} from '@texra-ai/worldline/schemas';
import { appSignalStream } from '@texra-ai/worldline/host';
import { frameSubscription } from '@texra/controllers/session/SessionFramer';
import type { ProjectOpenError } from '@texra/controllers/session/openProjectSession';
import { writeFileIfUnchanged } from '@texra/controllers/session/projectFileWrite';

import {
  BUILD_VERSION,
  protocolDigest,
  HISTORY_REPLACED,
  TaskFailed,
  TexraRpcs,
  type RecordRpc,
  type ServiceInfo,
} from './protocol';

import { HostWindows } from './hostWindows';
import { answerDefect } from '@texra/shared/session/bridgeErrors';

/** The newest tasks shown together, with live tasks always included. */
const TASK_LIST_LIMIT = 200;

/** The projects the service serves: one session per folder, opened on
 *  demand and released once nothing has held it for a while (`serve`
 *  opens them). */
export interface ServiceProjects {
  /** The session of `workspace`, opened on first use and leased for the
   *  caller's scope: a leased session is never released. */
  readonly open: (
    workspace: string,
  ) => Effect.Effect<LocalSession, ProjectOpenError, Scope.Scope>;
  /** The projects open or still opening. */
  readonly opened: SubscriptionRef.SubscriptionRef<number>;
}

/** The service's own state, kept by the transport that serves it. */
export interface ServiceControl {
  readonly socket: string;
  readonly startedAt: number;
  /** Clients connected now. */
  readonly clients: Effect.Effect<ReadonlySet<number>>;
  /** The service is leaving (a drain or a stop): no new task starts. */
  readonly draining: Effect.Effect<boolean>;
  /** Hold a task's start for the caller's scope, which a drain
   *  waits for; false, and nothing held, once the service is leaving. */
  readonly holdStart: Effect.Effect<boolean, never, Scope.Scope>;
  /** The watch streams open now: the service's socket closes once they
   *  have ended, so each carries its tasks' last rows. */
  readonly watching: SubscriptionRef.SubscriptionRef<number>;
  /** Stop now, or drain first; returns once the stop is asked. */
  readonly stop: (drain: boolean) => Effect.Effect<void>;
}

/** The runs a drain waits for: those held here and not between turns. A
 * launch counts even before the view shows it. Only service.hello needs
 * the full count. A project's lease also counts a run due to continue by
 * itself later (`openProjects`), which a drain stops: its rows keep the
 * time, and its next resume waits for it again. */
export const runsAtWork = (session: LocalSession) => {
  const view = session.view.current().listing;
  return Iterable.filter(
    session.heldIds(),
    (id) => runViewOf(view, id)?.standing.kind !== 'waiting',
  );
};

/** The handlers of {@link TexraRpcs}, over the `projects` and the
 *  transport's `control`. */
export const serviceHandlers = (
  projects: ServiceProjects,
  control: ServiceControl,
) =>
  TexraRpcs.toLayer(
    Effect.gen(function* () {
      const hosts = yield* HostWindows;
      yield* Effect.forkScoped(
        // The files this process's sessions announce their tasks wrote.
        Stream.runForEach(
          appSignalStream('workspaceFilesWritten'),
          ({ absolutePaths }) => hosts.filesWritten(absolutePaths),
        ),
      );
      /** Why a project's session gave no answer, as the procedure's own. */
      const failed = (error: Error) =>
        new TaskFailed({ message: error.message });
      /** The project's session, leased for the caller's scope. */
      const open = (workspace: string) =>
        Effect.mapError(projects.open(workspace), failed);
      /** A handler over the project's session: `read` answers it. */
      const session = <A>(
        workspace: string,
        read: (session: LocalSession) => Effect.Effect<A, Error>,
      ): Effect.Effect<A, TaskFailed> =>
        Effect.scoped(
          projects
            .open(workspace)
            .pipe(Effect.flatMap(read), Effect.mapError(failed)),
        );
      /** `client` drives the conversation of `id`: a child's question is
       *  answered for its root. */
      const drive = (client: number, held: LocalSession, id: RunId) =>
        Effect.suspend(() =>
          hosts.drive(
            client,
            runViewOf(held.view.current().listing, id)?.rootId ?? id,
          ),
        );
      const launch = <E>(
        workspace: string,
        client: number,
        id: RunId,
        start: (held: LocalSession) => Effect.Effect<Run, E>,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            if (!(yield* control.holdStart))
              return yield* new TaskFailed({
                message: 'The service is shutting down; start the task again.',
              });
            const held = yield* open(workspace);
            yield* drive(client, held, id);
            // The service's log keeps info lines and up. The VS Code E2E
            // waits for this one.
            yield* Effect.logInfo(`Starting run (runId: ${id})`);
            const { runId, activation } = yield* start(held).pipe(
              Effect.tapCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.void
                  : Effect.logWarning(
                      'A service task ended with a failure',
                      cause,
                    ),
              ),
              Effect.catchDefect((defect) =>
                Effect.fail(
                  new TaskFailed({ message: toErrorMessage(defect) }),
                ),
              ),
            );
            return { historyId: held.view.historyId, runId, activation };
          }),
        );
      const sessions = yield* Sessions;
      // cast: each member's handler answers that member of the project's
      // `Session.records`, which `RUN_RECORDS` types its procedure by.
      const records = Object.fromEntries(
        Struct.keys(RUN_RECORDS).map((member) => [
          `records.${member}`,
          ({ workspace, run }: { workspace: string; run: RunReference }) =>
            session(workspace, (held): Effect.Effect<unknown, Error> =>
              held.records[member](run),
            ),
        ]),
      ) as unknown as RpcGroup.HandlersFrom<RecordRpc>;
      return {
        'service.hello': Effect.fn('handlers.service.hello')(function* () {
          const draining = yield* control.draining;
          return {
            protocol: protocolDigest(),
            version: BUILD_VERSION,
            pid: process.pid,
            socket: control.socket,
            startedAt: control.startedAt,
            clients: (yield* control.clients).size,
            running: Num.sumAll(
              (yield* sessions.list).map((session) =>
                draining
                  ? Iterable.size(runsAtWork(session))
                  : session.heldIds().length,
              ),
            ),
            draining,
          } satisfies ServiceInfo;
        }),
        'service.stop': ({ drain }) => control.stop(drain),
        'tasks.list': ({ prefix }) =>
          sessions
            .projectRuns(
              prefix === undefined ? { limit: TASK_LIST_LIMIT } : { prefix },
            )
            .pipe(Effect.orDie),
        'task.watch': ({ workspace, subscribe }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              // Counted while it runs: the service's socket closes once every
              // watch has carried its tasks' last rows (`serve.ts`).
              yield* Effect.acquireRelease(
                SubscriptionRef.update(control.watching, (n) => n + 1),
                () => SubscriptionRef.update(control.watching, (n) => n - 1),
              );
              const held = yield* open(workspace);
              return frameSubscription(held.view.watch(subscribe));
            }),
          ),
        'task.result': ({ workspace, historyId, runId, activation }) =>
          session(workspace, (held) =>
            held.view.historyId === historyId
              ? Effect.map(
                  held.runResult(runId, activation),
                  ({ at, end }) => ({
                    ...end,
                    at,
                  }),
                )
              : Effect.fail(
                  new TaskFailed({
                    message: HISTORY_REPLACED,
                  }),
                ),
          ),
        'session.listRuns': ({ workspace, query }) =>
          session(workspace, (held) => held.listRuns(query)),
        'session.readMedia': ({ workspace, media }) =>
          session(workspace, (held) => held.readMedia(media)),
        'records.readMessages': ({ workspace, run, query }) =>
          session(workspace, (held) => held.records.readMessages(run, query)),
        'session.deleteRuns': ({ workspace, target }) =>
          session(workspace, (held) => held.deleteRuns(target)),
        ...records,
        'task.request': ({ workspace, request }, { client }) =>
          Effect.scoped(
            projects.open(workspace).pipe(
              Effect.mapError(
                (error) => new Rejected({ reason: error.message }),
              ),
              Effect.flatMap((held) =>
                Effect.tap(held.request(request), () =>
                  request.kind === 'followUp.send' ||
                  request.kind === 'followUp.report' ||
                  request.kind === 'request.decide'
                    ? drive(client.id, held, request.runId)
                    : Effect.void,
                ),
              ),
              Effect.catchDefect(answerDefect('Service request')),
            ),
          ),
        'task.start': ({ workspace, start }, { client }) => {
          const runId = start.runId ?? generateRunId();
          return launch(workspace, client.id, runId, (held) =>
            held.start({ ...start, runId }),
          );
        },
        'host.attach': ({ workspace, capabilities }, { client }) =>
          // The window's stream leases its project's session while it runs.
          Stream.unwrap(
            Effect.map(open(workspace), (held) =>
              hosts.attach(held, capabilities, client.id),
            ),
          ),
        'file.write': ({ path, contents, expected }) =>
          writeFileIfUnchanged(path, contents, expected),
        'host.focus': ({ attachment }) => hosts.focus(attachment),
        'host.answer': ({ attachment, message }) =>
          hosts.answer(attachment, message),
        'task.resume': ({ workspace, runId, apiKeys }, { client }) =>
          launch(workspace, client.id, runId, (held) =>
            held.resume(runId, { interactive: true, apiKeys }),
          ),
      };
    }),
  );
