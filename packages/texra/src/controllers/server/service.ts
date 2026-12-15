/**
 * The service's procedures over the sessions it holds. Each handler answers
 * from the session of the project it names, opened on first use through
 * the service's {@link ServiceProjects}; a task it starts or resumes is a
 * run of that session, on its own fiber, so a client that disconnects never
 * stops it. The service streams the inputs each client requests directly
 * from the session.
 */

import {
  Array as Arr,
  Cause,
  type Context,
  Effect,
  Number as Num,
  Result,
  Schema,
  Scope,
  type Semaphore,
  Stream,
  Struct,
  SubscriptionRef,
} from 'effect';
import type { RpcGroup } from 'effect/rpc';

import {
  type LocalSession,
  type Run,
  Sessions,
  type StartInput,
} from '@texra-ai/worldline';
import {
  RUN_RECORDS,
  type RunId,
  descendantRuns,
  toErrorMessage,
  Rejected,
} from '@texra-ai/worldline/schemas';
import { appSignalStream } from '@texra-ai/worldline/host';
import { frameSubscription } from '@texra/controllers/session/SessionFramer';
import { writeFileIfUnchanged } from '@texra/controllers/session/projectFileWrite';

import {
  BUILD_VERSION,
  PROTOCOL,
  TaskFailed,
  TaskStarted,
  TexraRpcs,
  type RecordRpc,
  type ServiceInfo,
} from './protocol';

import { HostWindows } from './hostWindows';
import { listTasks } from './taskList';
import { Internal } from '@texra/shared/session/bridgeErrors';

/** What the service's projects carry: how many are open, and how many have
 *  a run at work (not one waiting for its next message). */
export interface ServiceLoad {
  readonly open: number;
  readonly working: number;
}

/** A start publishes the run before returning its id. Serialize the
 * acceptance of commands with that publication, never the task itself. */
export interface ServiceProject {
  readonly session: LocalSession;
  readonly commands: Semaphore.Semaphore;
}

/** The projects the service serves: one session per folder, opened on
 *  demand and released once nothing has held it for a while (`serve`
 *  opens them). */
export interface ServiceProjects {
  /** The session of `workspace`, opened on first use and leased for the
   *  caller's scope: a leased session is never released. */
  readonly open: (
    workspace: string,
  ) => Effect.Effect<ServiceProject, Error, Scope.Scope>;
  /** The load the projects carry now, as it changes. */
  readonly load: SubscriptionRef.SubscriptionRef<ServiceLoad>;
}

/** Control lasts only for this client connection and the live conversation. */
export interface TaskOwner {
  readonly client: number;
  readonly project: string;
  readonly root: RunId;
}

/** The service's own state, kept by the transport that serves it. */
export interface ServiceControl {
  readonly socket: string;
  readonly startedAt: number;
  /** Clients connected now. */
  readonly clients: Effect.Effect<ReadonlySet<number>>;
  readonly owners: SubscriptionRef.SubscriptionRef<readonly TaskOwner[]>;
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

/** The runs of `session` at work: those its registry holds live that are
 *  not waiting for their next message. A started run is held before the
 *  view applies it, and counts. The one reading of "at work": a project's
 *  hold, the service's load and a drain's end all ask it. */
export const runsAtWork = (session: LocalSession): number => {
  const { runs } = session.view.current();
  return Arr.countBy(
    session.held(),
    ({ runId }) => runs.get(runId)?.position !== 'waiting',
  );
};

/** The tasks the service runs now, across the sessions its process holds
 *  open (`Sessions.list`, which waits on none still opening): every run
 *  their registries hold live, or with `atWork` only those at work
 *  ({@link runsAtWork}). */
export const runningTasks = Effect.fn('server.runningTasks')(function* (
  sessions: Context.Service.Shape<typeof Sessions>,
  atWork: boolean,
): Effect.fn.Return<number> {
  return Num.sumAll(
    (yield* sessions.list).map((session) =>
      atWork ? runsAtWork(session) : session.held().length,
    ),
  );
});

/** A handler that died answers `Internal` under a reference the service
 *  log carries the cause under, as the session bridge does. */
const internal = Effect.fn('handlers.internal')(function* (
  cause: Cause.Cause<unknown>,
) {
  const ref = crypto.randomUUID();
  yield* Effect.logError(`Service request ${ref} failed`, cause);
  return new Internal({ ref });
});

/**
 * What a start or a resume answers its client: the run it reached, or why
 * it reached none, which is the session's own failure, carried as the class
 * it is. A start that fails before its run opens has no row to show it: the
 * window that asked shows it. A client that disconnects once the session's
 * registry holds the run gives up only this answer: the run is its own
 * fiber's from then on, and a stop is how it ends. Before that (while the
 * session accepts the input, or a resume reads the runs above it) the work
 * is still this request's, so a disconnect there starts nothing and leaves
 * no row: the client that asked is gone, and nobody else was told of a run.
 */
const started = <E>(
  start: Effect.Effect<Run, E>,
): Effect.Effect<typeof TaskStarted.Type, E | TaskFailed> =>
  start.pipe(
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.logWarning('A service task ended with a failure', cause),
    ),
    Effect.catchDefect((defect) =>
      Effect.fail(new TaskFailed({ message: toErrorMessage(defect) })),
    ),
    Effect.map((run) => ({ runId: run.runId, activation: run.activation })),
  );

/** The handlers of {@link TexraRpcs}, over the `projects` and the
 *  transport's `control`. */
export const serviceHandlers = (
  projects: ServiceProjects,
  control: ServiceControl,
) =>
  TexraRpcs.toLayer(
    Effect.gen(function* () {
      // The start is held until the handler's scope ends, by when the
      // run is the registry's: a drain waits for a start already under way.
      const refuseWhileDraining = Effect.gen(function* () {
        if (!(yield* control.holdStart))
          return yield* new TaskFailed({
            message: 'The service is shutting down; start the task again.',
          });
      });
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
          projects.open(workspace).pipe(
            Effect.flatMap(({ session }) => read(session)),
            Effect.mapError(failed),
          ),
        );
      const rootOf = (held: LocalSession, id: RunId) =>
        held.view.current().runs.get(id)?.ancestors[0]?.id ?? id;
      const elsewhere = (held: LocalSession, client: number, id: RunId) => {
        const root = rootOf(held, id);
        return (
          held.held(root) !== undefined &&
          SubscriptionRef.getUnsafe(control.owners).some(
            (owner) =>
              owner.project === held.roots.storage &&
              owner.root === root &&
              owner.client !== client,
          )
        );
      };
      const claim = (held: LocalSession, client: number, id: RunId) =>
        Effect.gen(function* () {
          const root = rootOf(held, id);
          const project = held.roots.storage;
          const connected = yield* control.clients;
          yield* SubscriptionRef.update(control.owners, (owners) => {
            if (!connected.has(client)) return owners;
            return [
              ...owners.filter(
                (owner) =>
                  owner.project !== project ||
                  (owner.root !== root && held.held(owner.root) !== undefined),
              ),
              { client, project, root },
            ];
          });
        });
      const busy =
        'Another TeXRA window or terminal controls this task. Close it there and try again.';
      // A service task stays open for its windows' follow-ups.
      const startTask = (held: LocalSession, start: StartInput) =>
        held.start({ ...start, interactive: true });
      const sessions = yield* Sessions;
      // cast: each member's handler answers that member of the project's
      // `Session.records(runId)`, which `RUN_RECORDS` types its procedure by.
      const records = Object.fromEntries(
        Struct.keys(RUN_RECORDS).map((member) => [
          `records.${member}`,
          ({ workspace, runId }: { workspace: string; runId: RunId }) =>
            session(
              workspace,
              (held): Effect.Effect<unknown, Error> =>
                held.records(runId)[member],
            ),
        ]),
      ) as unknown as RpcGroup.HandlersFrom<RecordRpc>;
      return {
        'service.hello': Effect.fn('handlers.service.hello')(function* () {
          const draining = yield* control.draining;
          return {
            protocol: PROTOCOL.digest,
            version: BUILD_VERSION,
            pid: process.pid,
            socket: control.socket,
            startedAt: control.startedAt,
            clients: (yield* control.clients).size,
            running: yield* runningTasks(sessions, draining),
            draining,
          } satisfies ServiceInfo;
        }),
        'service.stop': ({ drain }) => control.stop(drain),
        'tasks.list': Effect.fn('tasks.list')(function* ({ all }) {
          return yield* listTasks(all);
        }, Effect.orDie),
        'task.observed': ({ workspace }, { client }) =>
          Stream.unwrap(
            Effect.map(open(workspace), ({ session: held }) =>
              Stream.zipLatestWith(
                SubscriptionRef.changes(control.owners),
                held.view.changes,
                (owners, view) =>
                  owners.flatMap((owner) =>
                    owner.client !== client.id &&
                    owner.project === held.roots.storage &&
                    view.runs.get(owner.root)?.holder === 'here'
                      ? descendantRuns(view, owner.root)
                      : [],
                  ),
              ).pipe(Stream.changes),
            ),
          ),
        'task.watch': ({ workspace, subscribe }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              // Counted while it runs: the service's socket closes once every
              // watch has carried its tasks' last rows (`serve.ts`).
              yield* Effect.acquireRelease(
                SubscriptionRef.update(control.watching, (n) => n + 1),
                () => SubscriptionRef.update(control.watching, (n) => n - 1),
              );
              const { session } = yield* open(workspace);
              return frameSubscription(session.view.watch(subscribe));
            }),
          ),
        'task.result': ({ workspace, runId, activation }) =>
          session(workspace, (held) =>
            Effect.map(held.run(runId, activation).result, (end) =>
              // The result arrives once the session's view shows the end.
              ({ ...end, at: held.view.head() }),
            ),
          ),
        'session.view': ({ workspace, runIds }) =>
          session(workspace, (held) => held.view.read(runIds)),
        'session.listRuns': ({ workspace }) =>
          session(workspace, (held) => held.listRuns),
        'session.deleteRuns': ({ workspace, target }) =>
          session(workspace, (held) => held.deleteRuns(target)),
        ...records,
        'task.request': ({ workspace, request }, { client }) =>
          Effect.scoped(
            projects.open(workspace).pipe(
              Effect.mapError(
                (error) => new Rejected({ reason: error.message }),
              ),
              Effect.flatMap(({ session: held, commands }) => {
                const id =
                  request.kind === 'policy.set'
                    ? request.change.runId
                    : request.runId;
                return Effect.gen(function* () {
                  if (
                    request.kind !== 'request.preview' &&
                    elsewhere(held, client.id, id)
                  )
                    return yield* new Rejected({ reason: busy });
                  const result = yield* held.request(request);
                  if (
                    request.kind === 'followUp.send' ||
                    request.kind === 'request.decide'
                  )
                    yield* claim(held, client.id, id);
                  return result;
                }).pipe(commands.withPermit);
              }),
              Effect.catchDefect((defect) =>
                internal(Cause.die(defect)).pipe(Effect.flatMap(Effect.fail)),
              ),
            ),
          ),
        'task.start': ({ workspace, start }, { client }) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* refuseWhileDraining;
              const { session: held, commands } = yield* open(workspace);
              return yield* Effect.gen(function* () {
                if (
                  start.continues &&
                  elsewhere(held, client.id, start.continues)
                )
                  return yield* new TaskFailed({ message: busy });
                const task = yield* started(startTask(held, start));
                yield* claim(held, client.id, task.runId);
                return task;
              }).pipe(commands.withPermit);
            }),
          ),
        'host.attach': ({ workspace, capabilities }) =>
          // The window's stream leases its project's session while it runs.
          Stream.unwrap(
            Effect.map(open(workspace), ({ session }) =>
              hosts.attach(session, capabilities),
            ),
          ),
        // The project's state store, the service's own: a window opens none.
        'state.get': ({ workspace, keys }) =>
          session(workspace, (held) =>
            Effect.map(
              Effect.forEach(keys, (key) =>
                held.roots.workspaceState.get(key).pipe(
                  // The store answers what it holds, which is JSON.
                  Effect.flatMap((value) =>
                    value === undefined
                      ? Effect.succeed([key, {}] as const)
                      : Effect.map(
                          Schema.decodeUnknownEffect(Schema.Json)(value),
                          (json) => [key, { value: json }] as const,
                        ),
                  ),
                ),
              ),
              (entries) => Object.fromEntries(entries),
            ),
          ),
        'state.set': ({ workspace, next, ifCurrent }) =>
          session(workspace, (held) => {
            const keys = Object.keys(next);
            // With `ifCurrent`, written only while the stored values are the
            // ones the window read: its read-modify-write, as one step here.
            return held.roots.workspaceState.modify(keys, (current) =>
              Result.succeed(
                ifCurrent === null ||
                  keys.every(
                    (key) =>
                      JSON.stringify(current[key]) ===
                      JSON.stringify(ifCurrent[key]?.value),
                  )
                  ? ([
                      true,
                      Object.fromEntries(
                        keys.map((key) => [key, next[key]?.value]),
                      ),
                    ] as const)
                  : ([false] as const),
              ),
            );
          }),
        'file.write': ({ path, contents, expected }) =>
          writeFileIfUnchanged(path, contents, expected),
        'host.focus': ({ attachment }) => hosts.focus(attachment),
        'host.answer': ({ attachment, message }) =>
          hosts.answer(attachment, message),
        'task.resume': ({ workspace, runId, apiKeys }, { client }) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* refuseWhileDraining;
              const { session, commands } = yield* open(workspace);
              return yield* Effect.gen(function* () {
                if (elsewhere(session, client.id, runId))
                  return yield* new TaskFailed({ message: busy });
                const task = yield* started(
                  session.resume(runId, { interactive: true, apiKeys }),
                );
                yield* claim(session, client.id, task.runId);
                return task;
              }).pipe(commands.withPermit);
            }),
          ),
      };
    }),
  );
