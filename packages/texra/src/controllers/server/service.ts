/**
 * The service's procedures over the sessions it holds. Each handler answers
 * from the session of the project it names, opened on first use through
 * the service's {@link ServiceProjects}; a task it starts or resumes is a
 * run of that session, on its own fiber, so a client that disconnects never
 * stops it. The service streams the inputs each client requests directly
 * from the session.
 */

// Node imports
import { isDeepStrictEqual } from 'node:util';

import {
  Cause,
  Effect,
  Equal,
  Exit,
  Iterable,
  Number as Num,
  Option,
  RcMap,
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
  type SessionListing,
  toErrorMessage,
  Rejected,
} from '@texra-ai/worldline/schemas';
import type { SessionViewInput } from '@texra-ai/worldline/transcript';
import { appSignalStream } from '@texra-ai/worldline/host';
import { frameSubscription } from '@texra/controllers/session/SessionFramer';
import type { ProjectOpenError } from '@texra/controllers/session/openProjectSession';
import { writeFileIfUnchanged } from '@texra/controllers/session/projectFileWrite';

import {
  BUILD_VERSION,
  PROTOCOL,
  HISTORY_REPLACED,
  TaskFailed,
  TexraRpcs,
  type RecordRpc,
  type ServiceInfo,
} from './protocol';

import { HostWindows } from './hostWindows';
import { Internal } from '@texra/shared/session/bridgeErrors';

/** The newest tasks shown together, with live tasks always included. */
const TASK_LIST_LIMIT = 200;

/** A conversation stays with the same window through every opening and
 * while any of its runs is held. Child runs share their root's owner. */
export type ConversationOwners = ReadonlyMap<
  RunId,
  {
    readonly client: number;
    readonly openings: number;
    readonly accepted: boolean;
  }
>;

/** The session and command ordering shared by every connection to a project. */
export interface ServiceProject {
  readonly session: LocalSession;
  /** Calls sharing a conversation keep their order. A slow attachment
   * read must not delay a Stop in an unrelated conversation. */
  readonly commands: RcMap.RcMap<RunId, Semaphore.Semaphore>;
  /** A conversation's root and the connection controlling it. */
  readonly owners: SubscriptionRef.SubscriptionRef<ConversationOwners>;
}

/** The projects the service serves: one session per folder, opened on
 *  demand and released once nothing has held it for a while (`serve`
 *  opens them). */
export interface ServiceProjects {
  /** The session of `workspace`, opened on first use and leased for the
   *  caller's scope: a leased session is never released. */
  readonly open: (
    workspace: string,
  ) => Effect.Effect<ServiceProject, ProjectOpenError, Scope.Scope>;
  /** One entry per project from opening to release. A disconnect
   * releases its conversations in every project it controlled. */
  readonly active: SubscriptionRef.SubscriptionRef<
    readonly ServiceProject['owners'][]
  >;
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
      const rootOf = (view: SessionListing, id: RunId) =>
        runViewOf(view, id)?.rootId ?? id;
      // A child can resume after its parent ends. Control covers the
      // conversation while any of its runs is held, even before the view
      // has applied the latest change of holder.
      const liveRoots = (session: LocalSession) => {
        const view = session.view.current().listing;
        return new Set(
          Iterable.map(session.heldIds(), (id) => rootOf(view, id)),
        );
      };
      const controlledByPeer = (
        { session, owners }: ServiceProject,
        client: number,
        root: RunId,
      ) => {
        const owner = SubscriptionRef.getUnsafe(owners).get(root);
        return (
          owner !== undefined &&
          owner.client !== client &&
          (owner.openings > 0 || liveRoots(session).has(root))
        );
      };
      const peerRoots = (
        { session, owners }: ServiceProject,
        client: number,
      ) => {
        const roots: RunId[] = [];
        let live: Set<RunId> | undefined;
        for (const [root, owner] of SubscriptionRef.getUnsafe(owners)) {
          if (owner.client === client) continue;
          if (owner.openings || (live ??= liveRoots(session)).has(root))
            roots.push(root);
        }
        return roots;
      };
      const claim = (
        { session, owners }: ServiceProject,
        client: number,
        root: RunId,
        reason: 'launch' | 'command',
      ) =>
        SubscriptionRef.updateSomeEffect(owners, (current) =>
          Effect.map(control.clients, (connected) => {
            if (!connected.has(client)) return Option.none();
            const owner = current.get(root);
            if (
              owner?.client === client &&
              owner.accepted &&
              reason === 'command'
            )
              return Option.none();
            const live = liveRoots(session);
            const next = new Map(
              Iterable.filter(
                current,
                ([candidate, claim]) =>
                  claim.openings > 0 || live.has(candidate),
              ),
            );
            const previous = next.get(root);
            const openings =
              (previous?.openings ?? 0) + (reason === 'launch' ? 1 : 0);
            const accepted =
              reason === 'command' || previous?.accepted === true;
            return Option.some(next.set(root, { client, openings, accepted }));
          }),
        );
      const busy =
        'Another TeXRA window or terminal controls this task. Close it there and try again.';
      const withControl = <A, E, R>(
        project: ServiceProject,
        client: number,
        id: RunId,
        continues: RunId | undefined,
        perform: (root: RunId) => Effect.Effect<A, E, R>,
      ) =>
        Effect.gen(function* () {
          const { view } = project.session;
          const { listing } = view.current();
          const root = rootOf(listing, id);
          const targets = [{ target: id, root }];
          if (continues)
            targets.push({
              target: continues,
              root: rootOf(listing, continues),
            });
          let command = Effect.suspend(
            (): Effect.Effect<A, E | Rejected, R> => {
              const current = view.current().listing;
              for (const { target, root } of targets) {
                // A removal can change a child's root while the command waits.
                if (rootOf(current, target) !== root)
                  return Effect.fail(
                    new Rejected({
                      reason: 'The selected conversation changed.',
                    }),
                  );
                if (controlledByPeer(project, client, root))
                  return Effect.fail(new Rejected({ reason: busy }));
              }
              return perform(root);
            },
          );
          // A continuation reads another conversation's grants. Acquire
          // both in a fixed order even when two starts name one another.
          const keys = new Set(targets.map((target) => target.root));
          for (const key of [...keys].sort()) {
            const permit = yield* RcMap.get(project.commands, key);
            command = permit.withPermit(command);
          }
          return yield* command;
        });
      // Only the reservation needs the permit. Model setup can block
      // until a Stop from that very window gets through.
      const launch = <E>(
        workspace: string,
        client: number,
        id: RunId,
        continues: RunId | undefined,
        start: (held: LocalSession) => Effect.Effect<Run, E>,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            if (!(yield* control.holdStart))
              return yield* new TaskFailed({
                message: 'The service is shutting down; start the task again.',
              });
            const project = yield* open(workspace);
            const { session: held, owners } = project;
            yield* withControl(project, client, id, continues, (root) =>
              Effect.acquireRelease(
                claim(project, client, root, 'launch'),
                (_, exit) =>
                  SubscriptionRef.updateSome(owners, (current) => {
                    // A disconnect releases control immediately. An old
                    // answer never claims it back from another window.
                    const owner = current.get(root);
                    if (owner?.client !== client) return Option.none();
                    const next = new Map(current);
                    const openings = owner.openings - 1;
                    // Giving up a wait leaves a registered run with its
                    // caller. A refused launch cannot take another run.
                    const registered = held.held(id) !== undefined;
                    const accepted =
                      owner.accepted ||
                      Exit.isSuccess(exit) ||
                      (registered && Cause.hasInterruptsOnly(exit.cause));
                    if (
                      openings > 0 ||
                      (accepted && (registered || liveRoots(held).has(root)))
                    )
                      next.set(root, { client, openings, accepted });
                    else next.delete(root);
                    return Option.some(next);
                  }),
              ),
            ).pipe(Effect.mapError(failed));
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
            protocol: PROTOCOL.digest,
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
        'task.watch': ({ workspace, subscribe }, { client }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              // Counted while it runs: the service's socket closes once every
              // watch has carried its tasks' last rows (`serve.ts`).
              yield* Effect.acquireRelease(
                SubscriptionRef.update(control.watching, (n) => n + 1),
                () => SubscriptionRef.update(control.watching, (n) => n - 1),
              );
              const project = yield* open(workspace);
              // A change of control can arrive without a commit. Repeat
              // only the local snapshot and its last delivered cursor.
              let local:
                | Extract<SessionViewInput, { _tag: 'local' }>
                | undefined;
              let drained: SessionViewInput | undefined;
              const ownership = SubscriptionRef.changes(project.owners).pipe(
                Stream.map(() => undefined),
              );
              return frameSubscription(
                project.session.view.watch(subscribe).pipe(
                  Stream.merge(ownership, { haltStrategy: 'left' }),
                  Stream.filterMap((batch) => {
                    if (batch) {
                      const last = batch.at(-1);
                      if (last?._tag === 'drained') drained = last;
                      const first = batch[0];
                      if (first?._tag !== 'local') return Result.succeed(batch);
                      local = {
                        ...first,
                        controlledElsewhere: peerRoots(project, client.id),
                      };
                      return Result.succeed(batch.with(0, local));
                    }
                    if (!local || !drained) return Result.failVoid;
                    const controlledElsewhere = peerRoots(project, client.id);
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
              Effect.flatMap((project) => {
                const command = project.session.request(request);
                if (request.kind === 'request.preview') return command;
                const id =
                  request.kind === 'policy.set'
                    ? request.change.runId
                    : request.runId;
                return withControl(project, client.id, id, undefined, (root) =>
                  command.pipe(
                    Effect.tap(() =>
                      request.kind === 'followUp.send' ||
                      request.kind === 'followUp.report' ||
                      request.kind === 'request.decide'
                        ? claim(project, client.id, root, 'command')
                        : Effect.void,
                    ),
                  ),
                );
              }),
              Effect.catchDefect((defect) =>
                internal(Cause.die(defect)).pipe(Effect.flatMap(Effect.fail)),
              ),
            ),
          ),
        'task.start': ({ workspace, start }, { client }) => {
          const runId = start.runId ?? generateRunId();
          return launch(workspace, client.id, runId, start.continues, (held) =>
            held.start({ ...start, runId, interactive: true }),
          );
        },
        'host.attach': ({ workspace, capabilities }, { client }) =>
          // The window's stream leases its project's session while it runs.
          Stream.unwrap(
            Effect.map(open(workspace), ({ session, owners }) =>
              hosts.attach(
                session,
                capabilities,
                (id) =>
                  SubscriptionRef.getUnsafe(owners).get(
                    rootOf(session.view.current().listing, id),
                  )?.client === client.id,
              ),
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
            // Both sides are decoded JSON: compared by content, not key order.
            return held.roots.workspaceState.modify(keys, (current) =>
              Result.succeed(
                ifCurrent === null ||
                  keys.every((key) =>
                    isDeepStrictEqual(current[key], ifCurrent[key]?.value),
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
          launch(workspace, client.id, runId, undefined, (held) =>
            held.resume(runId, { interactive: true, apiKeys }),
          ),
      };
    }),
  );
