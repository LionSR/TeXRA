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
  Equal,
  Exit,
  Iterable,
  Number as Num,
  Option,
  PubSub,
  RcMap,
  Result,
  type Scope,
  Semaphore,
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
  protocolDigest,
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

/** One conversation's claim: the client controlling it, its launches still
 *  under way, and whether a launch or a command of that client was taken. */
interface Claim {
  readonly client: number;
  readonly launches: number;
  readonly taken: boolean;
}

/** The service's clients, as a project's control follows them. */
export interface ServiceClients {
  /** Clients connected now. */
  readonly connected: Effect.Effect<ReadonlySet<number>>;
  /** Each client as it disconnects. */
  readonly departures: PubSub.PubSub<number>;
}

const BUSY =
  'Another TeXRA window or terminal controls this task. Close it there and try again.';

/**
 * Which client controls each of `session`'s conversations, for the caller's
 * scope: the window or terminal that last launched it, sent it a message or
 * decided one of its requests. A conversation is its root run, and its child
 * runs share its controller. A claim holds while a launch of it is under way
 * or a run of the conversation is held, even before the view has applied
 * the latest change of holder; every reader below decides by that one rule.
 * Commands on one conversation take its lane, in order; a slow attachment
 * read never delays a Stop in another conversation.
 */
export const makeConversationControl = Effect.fn('makeConversationControl')(
  function* (session: LocalSession, clients: ServiceClients) {
    const claims = yield* SubscriptionRef.make<ReadonlyMap<RunId, Claim>>(
      new Map(),
    );
    const lanes = yield* RcMap.make({
      lookup: (_root: RunId) => Semaphore.make(1),
    });
    const rootOf = (listing: SessionListing, id: RunId) =>
      runViewOf(listing, id)?.rootId ?? id;
    // A child can resume after its parent ends: a held run counts for its
    // conversation's root.
    const liveRoots = () => {
      const { listing } = session.view.current();
      return new Set(
        Iterable.map(session.heldIds(), (id) => rootOf(listing, id)),
      );
    };
    /** Whether a claim holds: the one rule. The held runs are read once
     *  per decision, and only when a claim has no launch under way. */
    const holding = () => {
      let live: ReadonlySet<RunId> | undefined;
      return (root: RunId, claim: Claim) =>
        claim.launches > 0 || (live ??= liveRoots()).has(root);
    };
    /** The client controlling `root` now, if any. */
    const controller = (root: RunId) => {
      const claim = SubscriptionRef.getUnsafe(claims).get(root);
      return claim !== undefined && holding()(root, claim)
        ? claim.client
        : undefined;
    };
    /** `client` claims `root`, by a launch or a taken command. A client
     *  that has left claims nothing, and claims that no longer hold go. */
    const claim = (client: number, root: RunId, launch: boolean) =>
      SubscriptionRef.updateSomeEffect(claims, (current) =>
        Effect.map(clients.connected, (connected) => {
          if (!connected.has(client)) return Option.none();
          const previous = current.get(root);
          if (!launch && previous?.client === client && previous.taken)
            return Option.none();
          const holds = holding();
          const next = new Map(
            Iterable.filter(current, ([candidate, held]) =>
              holds(candidate, held),
            ),
          );
          const kept = next.get(root);
          return Option.some(
            next.set(root, {
              client,
              launches: (kept?.launches ?? 0) + (launch ? 1 : 0),
              taken: !launch || kept?.taken === true,
            }),
          );
        }),
      );
    // A client that left controls nothing. Subscribed before any claim, so
    // no departure goes unheard.
    const departures = yield* PubSub.subscribe(clients.departures);
    yield* Effect.forkScoped(
      Stream.runForEach(Stream.fromSubscription(departures), (client) =>
        SubscriptionRef.updateSome(claims, (current) =>
          Iterable.some(current.values(), (held) => held.client === client)
            ? Option.some(
                new Map(
                  Iterable.filter(
                    current,
                    ([, held]) => held.client !== client,
                  ),
                ),
              )
            : Option.none(),
        ),
      ),
    );
    return {
      /**
       * Run `client`'s command on the conversations of `ids`, the first
       * being the one it acts on (`perform` gets its root), in each one's
       * lane. It is refused while another client controls one of them, or
       * when a removal moved a run to another conversation while it waited.
       * `launching` and `taken` are called from inside it.
       */
      command: <A, E, R>(
        client: number,
        ids: readonly [RunId, ...RunId[]],
        perform: (root: RunId) => Effect.Effect<A, E, R>,
      ) =>
        Effect.gen(function* () {
          const { listing } = session.view.current();
          const targets = ids.map((target) => ({
            target,
            root: rootOf(listing, target),
          }));
          const acted = rootOf(listing, ids[0]);
          let command = Effect.suspend(
            (): Effect.Effect<A, E | Rejected, R> => {
              const current = session.view.current().listing;
              for (const { target, root } of targets) {
                // A removal can change a child's root while the command waits.
                if (rootOf(current, target) !== root)
                  return Effect.fail(
                    new Rejected({
                      reason: 'The selected conversation changed.',
                    }),
                  );
                const holder = controller(root);
                if (holder !== undefined && holder !== client)
                  return Effect.fail(new Rejected({ reason: BUSY }));
              }
              return perform(acted);
            },
          );
          // A continuation reads another conversation's grants. Take both
          // lanes in a fixed order even when two starts name one another.
          for (const root of [...new Set(targets.map((t) => t.root))].sort()) {
            const lane = yield* RcMap.get(lanes, root);
            command = lane.withPermit(command);
          }
          return yield* command;
        }),
      /** `client` controls `root` for the caller's scope, a launch of `id`
       *  under way. It keeps control after the launch if the launch was
       *  taken (its run registered, or it succeeded) and the conversation
       *  is held. */
      launching: (client: number, root: RunId, id: RunId) =>
        Effect.acquireRelease(claim(client, root, true), (_, exit) =>
          SubscriptionRef.updateSome(claims, (current) => {
            // A departure releases control at once. An old answer never
            // claims it back from another client.
            const held = current.get(root);
            if (held?.client !== client) return Option.none();
            const next = new Map(current);
            const launches = held.launches - 1;
            // Giving up a wait leaves a registered run with its caller. A
            // refused launch cannot take another run.
            const registered = session.held(id) !== undefined;
            const taken =
              held.taken ||
              Exit.isSuccess(exit) ||
              (registered && Cause.hasInterruptsOnly(exit.cause));
            if (
              launches > 0 ||
              (taken && (registered || liveRoots().has(root)))
            )
              next.set(root, { client, launches, taken });
            else next.delete(root);
            return Option.some(next);
          }),
        ).pipe(Effect.asVoid),
      /** The session took `client`'s message or decision on `root`. */
      taken: (client: number, root: RunId) => claim(client, root, false),
      /** Whether `client` controls the conversation of `id`. */
      controls: (client: number, id: RunId) =>
        controller(rootOf(session.view.current().listing, id)) === client,
      /** The conversations another client controls. */
      peerRoots: (client: number) => {
        const holds = holding();
        const roots: RunId[] = [];
        for (const [root, held] of SubscriptionRef.getUnsafe(claims))
          if (held.client !== client && holds(root, held)) roots.push(root);
        return roots;
      },
      /** Each change of a claim. */
      changes: SubscriptionRef.changes(claims).pipe(Stream.as(undefined)),
    };
  },
);
type ConversationControl = Effect.Success<
  ReturnType<typeof makeConversationControl>
>;

/** A project's session and the control of its conversations, shared by
 *  every connection to it. */
export interface ServiceProject {
  readonly session: LocalSession;
  readonly control: ConversationControl;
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
            const { session: held, control: conversations } =
              yield* open(workspace);
            yield* conversations
              .command(
                client,
                continues === undefined ? [id] : [id, continues],
                (root) => conversations.launching(client, root, id),
              )
              .pipe(Effect.mapError(failed));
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
              const { control: conversations } = project;
              return frameSubscription(
                project.session.view.watch(subscribe).pipe(
                  Stream.merge(conversations.changes, {
                    haltStrategy: 'left',
                  }),
                  Stream.filterMap((batch) => {
                    if (batch) {
                      const last = batch.at(-1);
                      if (last?._tag === 'drained') drained = last;
                      const first = batch[0];
                      if (first?._tag !== 'local') return Result.succeed(batch);
                      local = {
                        ...first,
                        controlledElsewhere: conversations.peerRoots(client.id),
                      };
                      return Result.succeed(batch.with(0, local));
                    }
                    if (!local || !drained) return Result.failVoid;
                    const controlledElsewhere = conversations.peerRoots(
                      client.id,
                    );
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
                const { control: conversations } = project;
                return conversations.command(client.id, [id], (root) =>
                  command.pipe(
                    Effect.tap(() =>
                      request.kind === 'followUp.send' ||
                      request.kind === 'followUp.report' ||
                      request.kind === 'request.decide'
                        ? conversations.taken(client.id, root)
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
            Effect.map(open(workspace), ({ session, control }) =>
              hosts.attach(session, capabilities, (id) =>
                control.controls(client.id, id),
              ),
            ),
          ),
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
