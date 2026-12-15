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
  Equal,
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

import { type LocalSession, type Run, Sessions } from '@texra-ai/worldline';
import {
  rootIdOf,
  runViewOf,
  RUN_RECORDS,
  type RunId,
  toErrorMessage,
  Rejected,
} from '@texra-ai/worldline/schemas';
import type { SessionViewInput } from '@texra-ai/worldline/transcript';
import { appSignalStream } from '@texra-ai/worldline/host';
import { frameSubscription } from '@texra/controllers/session/SessionFramer';
import { writeFileIfUnchanged } from '@texra/controllers/session/projectFileWrite';

import {
  BUILD_VERSION,
  PROTOCOL,
  TaskFailed,
  TexraRpcs,
  type RecordRpc,
  type ServiceInfo,
} from './protocol';

import { HostWindows } from './hostWindows';
import { Internal } from '@texra/shared/session/bridgeErrors';

/** The newest tasks shown together, with live tasks always included. */
const TASK_LIST_LIMIT = 200;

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
  const view = session.view.current();
  return Arr.countBy(
    session.held(),
    ({ runId }) => runViewOf(view, runId)?.position !== 'waiting',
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
          projects.open(workspace).pipe(
            Effect.flatMap(({ session }) => read(session)),
            Effect.mapError(failed),
          ),
        );
      const rootOf = (held: LocalSession, id: RunId) => {
        const run = runViewOf(held.view.current(), id);
        return run ? rootIdOf(run) : id;
      };
      // A child can resume after its parent ends. Control covers the
      // conversation while any of its runs is held, even before the view
      // has applied the latest change of holder.
      const liveRoots = (held: LocalSession) =>
        new Set(held.held().map(({ runId }) => rootOf(held, runId)));
      const elsewhere = (held: LocalSession, client: number) => {
        const roots: RunId[] = [];
        let live: Set<RunId> | undefined;
        for (const owner of SubscriptionRef.getUnsafe(control.owners)) {
          if (owner.project !== held.roots.storage || owner.client === client)
            continue;
          live ??= liveRoots(held);
          if (live.has(owner.root)) roots.push(owner.root);
        }
        return roots;
      };
      const claim = (held: LocalSession, client: number, id: RunId) =>
        SubscriptionRef.updateEffect(control.owners, (owners) =>
          Effect.map(control.clients, (connected) => {
            if (!connected.has(client)) return owners;
            const root = rootOf(held, id);
            const project = held.roots.storage;
            const live = liveRoots(held);
            return [
              ...owners.filter(
                (owner) =>
                  owner.project !== project ||
                  (owner.root !== root && live.has(owner.root)),
              ),
              { client, project, root },
            ];
          }),
        );
      const busy =
        'Another TeXRA window or terminal controls this task. Close it there and try again.';
      // A drain waits for a launch until the session holds the run.
      // Only accepting the launch and assigning control need the permit.
      const launch = <E>(
        workspace: string,
        client: number,
        id: RunId | undefined,
        start: (held: LocalSession) => Effect.Effect<Run, E>,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            if (!(yield* control.holdStart))
              return yield* new TaskFailed({
                message: 'The service is shutting down; start the task again.',
              });
            const { session: held, commands } = yield* open(workspace);
            return yield* Effect.gen(function* () {
              if (id && elsewhere(held, client).includes(rootOf(held, id)))
                return yield* new TaskFailed({ message: busy });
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
              yield* claim(held, client, runId);
              return { runId, activation };
            }).pipe(commands.withPermit);
          }),
        );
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
        'tasks.list': ({ prefix }) =>
          sessions
            .projectRuns(
              prefix === undefined ? { limit: TASK_LIST_LIMIT } : { prefix },
            )
            .pipe(Effect.orDie),
        'task.watch': ({ workspace, subscribe }, { client }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              // Counted while it runs: the service's socket closes once every
              // watch has carried its tasks' last rows (`serve.ts`).
              yield* Effect.acquireRelease(
                SubscriptionRef.update(control.watching, (n) => n + 1),
                () => SubscriptionRef.update(control.watching, (n) => n - 1),
              );
              const { session } = yield* open(workspace);
              // A change of control can arrive without a commit. Repeat
              // only the local snapshot and its last delivered cursor.
              let local:
                | Extract<SessionViewInput, { _tag: 'local' }>
                | undefined;
              let drained: SessionViewInput | undefined;
              const ownership = SubscriptionRef.changes(control.owners).pipe(
                Stream.map(() => undefined),
              );
              return frameSubscription(
                session.view.watch(subscribe).pipe(
                  Stream.merge(ownership, { haltStrategy: 'left' }),
                  Stream.filterMap((batch) => {
                    if (batch) {
                      const last = batch.at(-1);
                      if (last?._tag === 'drained') drained = last;
                      const first = batch[0];
                      if (first?._tag !== 'local') return Result.succeed(batch);
                      local = {
                        ...first,
                        controlledElsewhere: elsewhere(session, client.id),
                      };
                      return Result.succeed(batch.with(0, local));
                    }
                    if (!local || !drained) return Result.failVoid;
                    const controlledElsewhere = elsewhere(session, client.id);
                    if (
                      Equal.equals(
                        local.controlledElsewhere,
                        controlledElsewhere,
                      )
                    )
                      return Result.failVoid;
                    local = { ...local, controlledElsewhere };
                    return Result.succeed([local, drained]);
                  }),
                ),
              );
            }),
          ),
        'task.result': ({ workspace, runId, activation }) =>
          session(workspace, (held) =>
            Effect.map(held.run(runId, activation).result, (end) =>
              // The result arrives once the session's view shows the end.
              ({ ...end, at: held.view.head() }),
            ),
          ),
        'session.listRuns': ({ workspace, prefix }) =>
          session(workspace, (held) => held.listRuns(prefix)),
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
                    elsewhere(held, client.id).includes(rootOf(held, id))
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
          launch(workspace, client.id, start.continues, (held) =>
            held.start({ ...start, interactive: true }),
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
          launch(workspace, client.id, runId, (held) =>
            held.resume(runId, { interactive: true, apiKeys }),
          ),
      };
    }),
  );
