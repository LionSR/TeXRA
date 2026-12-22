/**
 * The session's runs: the fibers this process drives, one per run, forked
 * into the session's fiber set, and what a stop does with them.
 *
 * The registry holds one entry per run id it knows (`RunEntry`): the run's
 * state here, which each method reads and changes and nothing else does.
 * "Does this process run it" is one question, is it live or opening here
 * ({@link SessionRunRegistry.get}), which a launch, a stop, a deletion and
 * follow-up routing all ask, and which the session's view reads as
 * `runsHere`. A run is its fiber from the launch's first step
 * ({@link SessionRunRegistry.register}): the fiber opens the run (acquiring
 * its resources in a scope of its own and committing its first rows), then
 * runs it, then ends it. A launcher awaiting its child can release that
 * fiber. A stop commits the run's `run.stop` row when it has rows, then
 * the stops of every run held here under it (by the stored parent edges,
 * through an ended run between them), then interrupts its fiber, whose end
 * reads the reason from that row; a run whose opening the stop cut ends on
 * the rows that opening committed, and a run no fiber here drives ends in
 * the batch that records the stop.
 */

import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Schema,
  type Scope,
  Stream,
} from 'effect';

import { type EndError, stopRun } from '@agent/storage/runLifecycle';
import { readActivationResult } from '@agent/storage/runOwnership';
import { logFailure } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import {
  type CommitOrdinal,
  type LocalSnapshot,
  type ModelRetry,
  type RunId,
  type RunStopReason,
  runNoun,
} from '@shared/schemas';
import { DatabaseAggregateClosed, RunChanged } from '@shared/session/database';
import { runActionRejection } from '@shared/session/runActions';
import type { RunView } from '@shared/session/sessionView';
import type { SessionEventsShape } from '@shared/session/sessionEvents';
import {
  RunActive,
  Rejected,
  Unavailable,
  type RequestError,
} from '@shared/session/runtimeRequest';
import { SessionLog } from '@shared/session/runHistory';
import { ensureError } from '@utils/errors/errorMessage';

import type { LiveRun, RunControls } from './runs';
import type { RunServices } from './ToolServices';
import type { SessionServices } from './rootLaunch';

const CHANNEL = 'RunRegistry';

/** Another opening or run holds this id. */
export class RunLive extends Schema.TaggedError<RunLive>()('RunLive', {
  runId: Schema.String,
}) {
  override readonly message = `Run is already running: ${this.runId}`;
}

/**
 * The provider API-key variables a launch brought, by variable name
 * (`StartInput.apiKeys`), provided where the session starts or resumes
 * the run. A child it starts inherits those keys. A message that resumes
 * another run supplies only the keys from that message's client.
 */
export const LaunchKeys = Context.Reference<Readonly<Record<string, string>>>(
  '@texra-ai/worldline/LaunchKeys',
  { defaultValue: () => ({}) },
);

/** A stop reached the run before its opening answered: the launch is
 *  refused. A run whose first rows had committed also ends CANCELLED on
 *  them, with the stop's row. */
export class RunStopped extends Schema.TaggedError<RunStopped>()('RunStopped', {
  runId: Schema.String,
}) {
  override readonly message = `Run ${this.runId} was stopped before it started.`;
}

/** Run work refused because the session is disposed or closing. */
export class RunAdmissionClosed extends Schema.TaggedError<RunAdmissionClosed>()(
  'RunAdmissionClosed',
  { message: Schema.String },
) {}

/** How the session tracks work that needs the next free run id. */
export interface RunSchedule {
  /** Launches waiting to claim an id, for instance during a file operation. */
  readonly waiting: () => Iterable<RunId>;
  /** The opening succeeded and the loop can read its own input. */
  readonly opened: (run: LiveRun) => void;
  /** Called after a fiber releases its id, even if opening or cleanup failed. */
  readonly released: (id: RunId, run: LiveRun) => void;
}

/** What the session hands its runs. They read a run's parent from the
 *  session's log and keep no copy of their own. */
interface RunRegistryInit extends RunSchedule {
  /** The session's log: each run's parent edge. */
  readonly log: SessionLog['Service'];
  /** Remove one tree, provided the same run still owns its root. */
  readonly removeRun: SessionEventsShape['removeRun'];
  /** Tell the session's view what only this process knows of its runs:
   *  those driven here (`runsHere`), the whole set as a fiber is forked or
   *  exits, and the failed model calls they wait to send again
   *  (`retrying`). */
  readonly setLocal: (
    part: Partial<Pick<LocalSnapshot, 'runsHere' | 'retrying'>>,
  ) => void;
  /** Fork on the session's context and for its lifetime. */
  readonly fork: <A, E>(
    effect: Effect.Effect<A, E, Exclude<AgentRunServices, RunRegistry>>,
    options?: Effect.RunOptions,
  ) => Fiber.Fiber<A, E>;
}

type AnyFiber = Fiber.Fiber<unknown, unknown>;

/** Where a fiber is in its run. A failed opening still holds its id
 *  while its resources close, and a stop arriving then must record the end
 *  itself. The loop's controls exist from the activation until it exits. */
type Phase<O> =
  | { readonly phase: 'opening'; readonly failure?: Cause.Cause<O> }
  | { readonly phase: 'running'; readonly controls: RunControls | undefined }
  | { readonly phase: 'ending' };

/** The fiber driving the run here, from the launch's first step (its
 *  opening included) until it exits. */
interface Live<O = unknown> extends LiveRun {
  readonly runId: RunId;
  readonly kind: 'live';
  readonly fiber: AnyFiber;
  state: Phase<O>;
  /** Before the first commit the database has no parent edge to follow. */
  readonly openingParent: RunId | undefined;
  /** The first reason stands. A later user Stop can pause input received
   *  while this fiber is closing. Its write holds the id even on exit. */
  stop: (Ending & { readonly reason: RunStopReason }) | null;
}

/** A launcher's claim on this fiber, through its opening and its run. */
interface Claim<A, O> {
  readonly answer: Effect.Effect<A, O | LaunchRejection>;
  readonly release: () => Effect.Effect<void>;
}

/** A stop's rows commit for a run no fiber here drives, its end among
 *  them, or for one whose fiber exited as they did: a launch is refused
 *  meanwhile. A later user Stop or a file operation waits for `done`. */
interface Ending {
  readonly kind: 'ending';
  readonly done: Deferred.Deferred<void>;
}

/** A file operation or a deletion holds the run for its lifetime
 *  ({@link SessionRunRegistry.withInactiveRun}): a launch, a stop or another
 *  operation arriving meanwhile waits for `done`. The stop it found asked
 *  of the id before it had rows (`after`) stands again once it ends. */
interface Busy {
  readonly kind: 'busy';
  readonly done: Deferred.Deferred<void>;
  readonly after: Pending | undefined;
}

/** A stop asked of a run id with nothing here and no rows yet: a launch
 *  whose caller minted the id and has not reached the registry. Its launch
 *  is refused when it does (`RunStopped`), so the stop is not lost. Kept
 *  until that launch or the session's close. */
interface Pending {
  readonly kind: 'pending';
}

/** One run id's state here. An id with no entry is a run nothing here
 *  holds. */
type RunEntry = Pending | Live | Ending | Busy;

/** What a stop found and marked on its run ({@link SessionRunRegistry.stop}):
 *  nothing to do, ask again once an operation ends, or the run in the state
 *  the stop then acts on. */
type StopClaim =
  | { readonly kind: 'done'; readonly took: boolean }
  | { readonly kind: 'again'; readonly after: Effect.Effect<void> }
  | {
      readonly kind: 'live';
      readonly live: Live;
      readonly prior: Live['stop'];
      readonly end: boolean;
    }
  | { readonly kind: 'ending'; readonly ending: Ending };

/** How a stop went: a fiber here took it, none did, or none did and the
 *  run had no rows to record it on. */
type StopResult = 'took' | 'none' | 'no-rows';
type StopError = EndError | Unavailable;

/** Opening a run on its own fiber produces just the answer for its
 *  caller and the work the session keeps after the caller leaves. */
export type Launch<A, O, E> = Effect.Effect<
  {
    readonly answer: A;
    readonly controls?: RunControls;
    readonly run: (
      detach: () => void,
    ) => Effect.Effect<unknown, E, AgentRunServices>;
  },
  O,
  AgentRunServices | Scope.Scope
>;

/** The registry masks interruption between opening and recording the end.
 *  Only the work itself is interruptible. The end receives every exit. */
export const openedRun = <A, B, E, F>(
  answer: A,
  run: Effect.Effect<B, E, AgentRunServices>,
  end: (exit: Exit.Exit<B, E>) => Effect.Effect<unknown, F, AgentRunServices>,
  controls?: RunControls,
) => ({
  answer,
  controls,
  run: (detach: () => void) =>
    Effect.flatMap(Effect.exit(Effect.interruptible(run)), (exit) => {
      detach();
      return end(exit);
    }),
});

/** Why a launch is refused before or as its run opens. */
export type LaunchRejection = RunLive | RunAdmissionClosed | RunStopped;

/** Session-owned registry of runs: one per session, built by the session
 *  layer in that session's scope and provided as {@link RunRegistry}. */
export class SessionRunRegistry {
  /** Each run id's state here. */
  private readonly entries = new Map<RunId, RunEntry>();
  /** The immutable list last given to the session. A launch or exit
   *  replaces it, even when a run starts again under the same id. */
  private held: readonly RunId[] = Object.freeze([]);

  /** The failed model calls waiting to be sent again ({@link retrying}). */
  private readonly retries = new Map<RunId, ModelRetry>();

  private readonly requests = new Map<
    RunId,
    { callers: number; stopped: Deferred.Deferred<void> }
  >();

  /** The names taken in each conversation, by its root's id. */
  private readonly names = new Map<RunId, Set<string>>();

  /** The names taken in `root`'s conversation, which a launch adds its
   *  child's to (`nameChild`). `listed` reads those of its stored runs, once:
   *  a name is taken from its claim on, before its run has rows, so two
   *  launches at once never share one. */
  childNames(root: RunId, listed: () => Iterable<string>): Set<string> {
    const names = this.names.get(root) ?? new Set(listed());
    this.names.set(root, names);
    return names;
  }

  /** Run work is refused once the session is closing
   *  ({@link interruptAll}) or disposed. */
  private session: 'open' | 'closing' | 'disposed' = 'open';

  /** Whether the session is closing or closed: a run its close interrupts
   *  is left as its rows stand, with no stop and no end. */
  get closing(): boolean {
    return this.session !== 'open';
  }

  private readonly init: RunRegistryInit;
  constructor(init: RunRegistryInit) {
    this.init = init;
  }

  // --------------------------------------------------------------- queries

  /** The runs opening or running here, in registration order. */
  readonly heldIds = () => this.held;

  /** Concurrent callers may wait for one activation. Stop withdraws all
   *  outstanding requests for this id, including those still waiting to
   *  register. A later caller belongs to a fresh group. */
  resumeRequest(id: RunId) {
    return Effect.acquireRelease(
      Effect.sync(() => {
        const group = this.requests.get(id) ?? {
          callers: 0,
          stopped: Deferred.makeUnsafe<void>(),
        };
        group.callers++;
        this.requests.set(id, group);
        return { group, through: this.init.log.now(), holder: this.get(id) };
      }),
      ({ group }) =>
        Effect.sync(() => {
          if (--group.callers === 0 && this.requests.get(id) === group)
            this.requests.delete(id);
        }),
    ).pipe(
      Effect.map(({ group, through, holder }) => ({
        through,
        holder,
        stopped: Deferred.await(group.stopped),
      })),
    );
  }

  private withdraw(id: RunId): void {
    const group = this.requests.get(id);
    if (!group) return;
    this.requests.delete(id);
    Deferred.doneUnsafe(group.stopped, Effect.void);
  }

  /** The controls and exit of a run this process holds. */
  get(runId: RunId): LiveRun | undefined {
    const entry = this.entries.get(runId);
    return entry?.kind === 'live' ? entry : undefined;
  }

  /** A pending launch may fail without opening a reader. A stop holding
   *  the id while it finishes its cascade opens none. */
  opens(runId: RunId): Effect.Effect<boolean> {
    const entry = this.entries.get(runId);
    if (entry?.kind === 'ending' || entry?.kind === 'busy')
      return Effect.andThen(Deferred.await(entry.done), () =>
        this.opens(runId),
      );
    return entry?.kind === 'live' ? entry.opened : Effect.succeed(false);
  }

  /** The live descendants of `runId`, through any ended runs. If a
   *  launch or exit races the read, check the new set. */
  private heldUnder(runId: RunId): Effect.Effect<readonly Live[]> {
    return Effect.suspend(() => {
      const held = this.held;
      // Keep the fibers themselves. A later stop in the same cascade
      // must not interrupt a new holder that reused a child's id.
      const children: Live[] = [];
      const branches: RunId[] = [];
      for (const id of held) {
        if (id === runId) continue;
        const entry = this.entries.get(id);
        if (entry?.kind !== 'live') continue;
        children.push(entry);
        // An opening child may register while its branch is being read.
        branches.push(entry.openingParent ?? id);
      }
      const candidates = new Set(branches);
      candidates.delete(runId);
      if (!candidates.size) return Effect.succeed(children);
      return this.init.log.descendants(runId, [...candidates]).pipe(
        Effect.orDie,
        Effect.flatMap((below) => {
          if (this.held !== held) return this.heldUnder(runId);
          const under = new Set([runId, ...below]);
          return Effect.succeed(
            children.filter((child, index) =>
              under.has(branches[index] ?? child.runId),
            ),
          );
        }),
      );
    });
  }

  /** Delete the listed run and return the ids removed with it. Its creation
   *  commit identifies the exact run the caller saw, even if a later one
   *  reuses its id. A held descendant protects its ancestors. */
  remove(run: RunView): Effect.Effect<readonly RunId[], RequestError> {
    if (!run.actions.includes('delete'))
      return Effect.fail(
        new Rejected({ reason: runActionRejection(run, 'delete') }),
      );
    const runId = run.id;
    return Effect.gen({ self: this }, function* () {
      while (true) {
        // Wait without holding the run. A new notice, even one its
        // parent wrote on resume, makes the publisher ask us to check again.
        const checked = yield* this.init.log.beforeRemoval(runId);
        const marker = yield* this.withInactiveRun(
          runId,
          this.init.removeRun(runId, run.createdAt, checked),
        );
        if (marker) {
          for (const id of marker.runIds) this.withdraw(id);
          this.names.delete(runId);
          return marker.runIds;
        }
      }
    }).pipe(
      Effect.mapError((error): RequestError => {
        if (error instanceof RunLive) return new RunActive({ runId });
        const noun = runNoun(run);
        return new Unavailable({
          reason:
            error instanceof RunChanged
              ? `The ${noun} started again since its deletion was asked for; nothing was removed.`
              : error instanceof DatabaseAggregateClosed
                ? `The ${noun} is already removed.`
                : `The ${noun} could not be removed from the listing: ${error.message}`,
        });
      }),
    );
  }

  /**
   * `operation` on `runId` while no launch here drives it or any run under
   * it, and none starts meanwhile (a launch arriving waits for the
   * operation); `RunLive` if one does. A deletion's or a file operation's
   * step on the run, exclusive with its launch for the operation's whole
   * lifetime. One arriving while a stop's rows commit for the run waits
   * for them.
   */
  withInactiveRun<A, E, R>(
    runId: RunId,
    operation: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | RunLive, R> {
    return Effect.suspend(() => {
      const held = this.held;
      return Effect.flatMap(this.heldUnder(runId), (descendants) =>
        // The check and the hold are one step, released on every exit: a
        // launch that arrived while the edges were read is seen in it.
        Effect.acquireUseRelease(
          Effect.sync(() =>
            this.holdInactive(runId, held, descendants.length > 0),
          ),
          (hold): Effect.Effect<A, E | RunLive, R> => {
            switch (hold.kind) {
              case 'held':
                return operation;
              case 'live':
                return Effect.fail(new RunLive({ runId }));
              case 'again':
                return Effect.andThen(
                  hold.after,
                  this.withInactiveRun(runId, operation),
                );
            }
          },
          (hold) =>
            hold.kind === 'held'
              ? Effect.sync(() => this.pass(runId, hold.busy, hold.busy.after))
              : Effect.void,
        ),
      );
    });
  }

  /** {@link withInactiveRun}'s hold, decided and taken in one step once
   *  the run's descendants are read: the run is held, a launch drives it or
   *  a run under it, or the question is asked again (the held runs changed
   *  during the read, or another operation or a stop has the run). */
  private holdInactive(
    runId: RunId,
    held: readonly RunId[],
    descendants: boolean,
  ):
    | { readonly kind: 'held'; readonly busy: Busy }
    | { readonly kind: 'live' }
    | { readonly kind: 'again'; readonly after: Effect.Effect<void> } {
    if (this.held !== held) return { kind: 'again', after: Effect.void };
    if (descendants) return { kind: 'live' };
    const entry = this.entries.get(runId);
    switch (entry?.kind) {
      case 'live':
        return { kind: 'live' };
      case 'ending':
      case 'busy':
        return { kind: 'again', after: Deferred.await(entry.done) };
    }
    const busy: Busy = {
      kind: 'busy',
      done: Deferred.makeUnsafe<void>(),
      after: entry,
    };
    this.entries.set(runId, busy);
    return { kind: 'held', busy };
  }

  // -------------------------------------------------------------- launches

  /** Why this registry takes no run work, or `undefined` while it does. */
  private closedRejection(): RunAdmissionClosed | undefined {
    if (this.session === 'open') return undefined;
    const when =
      this.session === 'disposed' ? 'after session disposal' : 'while closing';
    const message = `Cannot register run work ${when}.`;
    return new RunAdmissionClosed({ message });
  }

  /** Tell the view the runs held here, as a run enters (before its
   *  opening commits, so the view shows it held by the time its rows
   *  apply) and as it leaves. */
  private publishHeld(held: RunId[]): void {
    this.held = Object.freeze(held);
    this.init.setLocal({ runsHere: this.held });
  }

  /** Wait out `pause` before a run's failed model call is sent again, the
   *  view showing `retry` meanwhile. */
  retrying(retry: ModelRetry, pause: Effect.Effect<void>): Effect.Effect<void> {
    const show = (shown: ModelRetry | null) =>
      Effect.sync(() => {
        if (shown === null) this.retries.delete(retry.runId);
        else this.retries.set(retry.runId, shown);
        this.init.setLocal({ retrying: [...this.retries.values()] });
      });
    return Effect.acquireUseRelease(
      show(retry),
      () => pause,
      () => show(null),
    );
  }

  /** `entry`, a state `runId` passes through, gives way to `next` (none:
   *  nothing is held of the run here any more), and what waited for it
   *  goes on. */
  private pass(runId: RunId, entry: Ending | Busy, next?: RunEntry): void {
    if (this.entries.get(runId) === entry) {
      if (next === undefined) this.entries.delete(runId);
      else this.entries.set(runId, next);
    }
    Deferred.doneUnsafe(entry.done, Effect.void);
  }

  /** The caller waits only for the opening. The run belongs to the session. */
  start<A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ): Effect.Effect<A, O | LaunchRejection> {
    return Effect.flatMap(
      this.register(runId, launch, parent),
      ({ answer }) => answer,
    );
  }

  /**
   * Claim the id and start the fiber in the session's context. A file
   * operation can delay the claim. Another holder or a stop still being
   * written rejects it with RunLive. A stop that arrived before the
   * launch rejects it with RunStopped.
   *
   * The fiber owns its resources, answers the launcher, and runs to its
   * end. The launcher can release this exact fiber even if another run
   * has since taken the id. A fresh child names its parent here so a stop
   * can reach it before the store records that edge.
   */
  register<A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ): Effect.Effect<Claim<A, O>, LaunchRejection> {
    return Effect.flatMap(
      LaunchKeys,
      (keys): Effect.Effect<Claim<A, O>, LaunchRejection> => {
        const refused = this.closedRejection();
        if (refused) return Effect.fail(refused);
        const entry = this.entries.get(runId);
        switch (entry?.kind) {
          case 'live':
          case 'ending':
            return Effect.fail(new RunLive({ runId }));
          case 'busy':
            return Effect.andThen(
              // No fiber to release yet. An awaiting call can still leave.
              Effect.interruptible(Deferred.await(entry.done)),
              this.register(runId, launch, parent),
            );
          case 'pending':
            this.entries.delete(runId);
            return Effect.fail(new RunStopped({ runId }));
        }
        const owner =
          parent === undefined ? undefined : this.entries.get(parent);
        if (owner?.kind === 'live' && owner.stop !== null)
          return Effect.fail(new RunStopped({ runId }));

        // A fork can run immediately or be scheduled. The opening sees its
        // own entry either way. Even an interrupt before it starts reaches
        // the observer, which releases the id and answers the launcher.
        const registered = Deferred.makeUnsafe<Live<O>>();
        const answer = Deferred.makeUnsafe<A, O | LaunchRejection>();
        const program = Effect.flatMap(Deferred.await(registered), (live) =>
          this.program(live, launch, answer),
        );
        const fiber = this.init.fork(
          program.pipe(
            Effect.provideService(RunRegistry, this),
            Effect.provideService(LaunchKeys, keys),
          ),
          // Even a stop before the first step must reach endUnopened.
          { uninterruptible: true },
        );
        const live: Live<O> = {
          kind: 'live',
          runId,
          fiber,
          get stopping() {
            return this.stop !== null;
          },
          opened: Effect.map(
            Effect.exit(Deferred.await(answer)),
            Exit.isSuccess,
          ),
          // A failure beside a stop is still reported, though the run's
          // outcome reads the stop (`outcomeFromCause`).
          drained: Effect.map(Fiber.await(fiber), (exit) =>
            Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
              ? ensureError(exit.cause)
              : undefined,
          ),
          state: { phase: 'opening' },
          get phase() {
            return this.state.phase;
          },
          get controls() {
            return this.state.phase === 'running'
              ? this.state.controls
              : undefined;
          },
          get openingParent() {
            return this.state.phase === 'opening' ? parent : undefined;
          },
          stop: null,
        };
        this.entries.set(runId, live);
        this.publishHeld([...this.held, runId]);
        fiber.addObserver((exit) => this.leave(live, answer, exit));
        Deferred.doneUnsafe(registered, Effect.succeed(live));
        return Effect.succeed({
          answer: Deferred.await(answer),
          release: () => {
            const stop = this.closing
              ? Effect.sync(() => live.fiber.interruptUnsafe())
              : this.stopping(live, 'released', true).pipe(
                  Effect.catchCause(
                    logFailure(
                      CHANNEL,
                      `Run ${runId}: its release was not recorded`,
                    ),
                  ),
                );
            return Effect.asVoid(Effect.andThen(stop, live.drained));
          },
        });
      },
    );
  }

  /** Release the id before notifying the session or answering a failed launch. */
  private leave<A, O>(
    live: Live<O>,
    answer: Deferred.Deferred<A, O | LaunchRejection>,
    exit: Exit.Exit<unknown, unknown>,
  ): void {
    const { runId } = live;
    const opened = Deferred.isDoneUnsafe(answer);
    if (this.entries.get(runId) === live) {
      // A stop still committing holds a launch off until its rows are in.
      if (live.stop && !Deferred.isDoneUnsafe(live.stop.done))
        this.entries.set(runId, live.stop);
      else this.entries.delete(runId);
      const remaining = [...this.held];
      remaining.splice(remaining.indexOf(runId), 1);
      this.publishHeld(remaining);
      if (!this.closing) this.init.released(runId, live);
    }
    // Once the run has left: a launcher told the run did not open finds
    // the id free.
    if (!opened)
      Deferred.doneUnsafe(
        answer,
        Exit.failCause(
          this.notOpened(
            runId,
            live.state.phase === 'opening' ? live.state.failure : undefined,
            exit,
          ),
        ),
      );
  }

  /** Why a run's fiber exited before its opening answered, as its launch
   *  is told: the opening's own failure, or, cut by nothing but an
   *  interruption, the session's close or a stop. A fiber that died before
   *  its opening ended dies the same way, a defect beside an interruption
   *  included, so the launch sees the bug rather than a stop: a run's fiber
   *  fails with nothing typed until its opening has answered. */
  private notOpened<O>(
    runId: RunId,
    opening: Cause.Cause<O> | undefined,
    exit: Exit.Exit<unknown, unknown>,
  ): Cause.Cause<O | LaunchRejection> {
    const cause = opening ?? (Exit.isFailure(exit) ? exit.cause : undefined);
    if (cause === undefined || Cause.hasInterruptsOnly(cause))
      return Cause.fail(this.closedRejection() ?? new RunStopped({ runId }));
    // A failure the opening did not raise is the run program's bug.
    return (
      opening ??
      Cause.fromReasons(
        cause.reasons.map((reason) =>
          Cause.isFailReason(reason)
            ? Cause.makeDieReason(reason.error)
            : reason,
        ),
      )
    );
  }

  /**
   * The run's fiber: the opening, interruptible, in the fiber's own scope;
   * then the answer to its launcher and the run, interruptible, whose
   * every exit reaches the run's end. A stop interrupts either: one that
   * cuts the opening, or meets one that failed, ends the run on the rows
   * the opening committed ({@link endUnopened}). The launcher's failure
   * is reported after the opening's resources close.
   */
  private program<A, O, E>(
    live: Live<O>,
    launch: Launch<A, O, E>,
    answer: Deferred.Deferred<A, O | LaunchRejection>,
  ): Effect.Effect<unknown, O | E, AgentRunServices> {
    return Effect.flatMap(
      Effect.exit(Effect.interruptible(launch)),
      (opened): Effect.Effect<unknown, O | E, AgentRunServices> => {
        if (Exit.isFailure(opened)) {
          // A stop already claimed leaves the end here. Every later one
          // sees this failure in claimStop and commits the end itself.
          live.state = { phase: 'opening', failure: opened.cause };
          return Effect.andThen(
            this.endUnopened(live),
            Effect.failCause(opened.cause),
          );
        }
        // A caller can issue a command as soon as the answer wakes it.
        const { value } = opened;
        live.state = { phase: 'running', controls: value.controls };
        this.init.opened(live);
        return Effect.andThen(
          Deferred.succeed(answer, value.answer),
          value.run(() => {
            live.state = { phase: 'ending' };
          }),
        );
      },
    ).pipe(Effect.scoped, (run) =>
      // The environment a launch reads is its session's workspace's.
      Effect.flatMap(SessionRoots, ({ workspace }) =>
        Effect.provide(run, workspaceEnvironmentLayer(workspace)),
      ),
    );
  }

  /**
   * The end of a run whose opening a stop cut, or which failed with a stop
   * asked: its `run.stop` and CANCELLED end, if it has rows and no end. The
   * stop wrote its row first when the run had rows then, and stopped the
   * runs under it; an opening it cut may have committed rows after that
   * (its batch is uninterruptible), which end here with the stop's reason.
   * One the store refused is said: the run reads as interrupted at its
   * next open.
   */
  private endUnopened({ runId, stop }: Live): Effect.Effect<void> {
    if (stop === null || this.session === 'disposed') return Effect.void;
    return stopRun(this.init.log, runId, stop.reason, 'finishOpening').pipe(
      Effect.catchCause(
        logFailure(
          CHANNEL,
          `Run ${runId}: the stop that cut its opening was not recorded`,
        ),
      ),
      Effect.asVoid,
    );
  }

  // ------------------------------------------------------------------ stop

  /** Interrupt the current holder without recording a stop. A closing
   *  session leaves unfinished work available for the next open. */
  interrupt(runId: RunId): boolean {
    const entry = this.entries.get(runId);
    if (entry?.kind !== 'live') return false;
    entry.fiber.interruptUnsafe();
    return true;
  }

  /**
   * Stop a run. Its `run.stop` row first, so a child
   * registering under it meanwhile is refused (`registrationRows`) and none
   * escapes; then every run held here under it, at any depth; then the
   * interruption of the fiber driving it here. A run no fiber drives here
   * gets its end in the same batch as the stop. A run still opening is
   * stopped the same way: its row if it has rows yet, then its fiber's
   * interruption, which refuses its launch; rows its opening committed
   * meanwhile end with the stop ({@link endUnopened}). A run whose id has
   * nothing here and no rows yet is a launch still on its way, refused
   * when it arrives. A run a file operation holds is stopped once the
   * operation ends. A stop whose row the store refuses still interrupts
   * the fibers it reaches here and fails with the store's error. A
   * closing session records no stop: the fiber is interrupted and the run
   * left as its rows stand.
   */
  stop(
    run: RunId | Pick<RunView, 'id' | 'createdAt'>,
    reason: RunStopReason,
  ): Effect.Effect<boolean, StopError> {
    const target =
      typeof run === 'string'
        ? run
        : { runId: run.id, createdAt: run.createdAt };
    return this.stopping(target, reason, true);
  }

  /**
   * One stop of one run: what it does is decided and marked on the run in
   * one step (`claimStop`), carried out, and the mark finished on every
   * exit. `cascade` is whether it reaches the runs under it and ends a run
   * no fiber here drives; a stop under an ancestor's cascade does neither,
   * the ancestor's covering the whole tree. Answers whether a fiber here
   * took the stop.
   */
  private stopping(
    target:
      | RunId
      | Live
      | { readonly runId: RunId; readonly createdAt: CommitOrdinal },
    reason: RunStopReason,
    cascade: boolean,
  ): Effect.Effect<boolean, StopError> {
    const runId = typeof target === 'string' ? target : target.runId;
    const expectedStart =
      typeof target !== 'string' && 'createdAt' in target
        ? target.createdAt
        : undefined;
    const changed = () =>
      new Unavailable({
        reason: 'The selected task changed before it could be stopped.',
      });
    const under = cascade ? this.stopUnder(runId, reason) : Effect.void;
    const record = (action: 'interrupt' | 'end') => {
      const waiting = new Set<RunId>();
      if (cascade && reason === 'user') {
        for (const id of this.init.waiting()) waiting.add(id);
        for (const id of this.requests.keys()) waiting.add(id);
      }
      const candidates = [...waiting].filter(
        (id) => id !== runId && !this.get(id),
      );
      return stopRun(
        this.init.log,
        runId,
        reason,
        action,
        expectedStart,
        candidates,
      ).pipe(
        Effect.map((children) => {
          if (!children) return false;
          for (const id of children) this.withdraw(id);
          return true;
        }),
      );
    };
    return Effect.acquireUseRelease(
      Effect.gen({ self: this }, function* (): Effect.fn.Return<
        StopClaim,
        StopError
      > {
        const holder = this.entries.get(runId);
        if (typeof target !== 'string' && 'kind' in target && holder !== target)
          return { kind: 'done', took: false };
        // A busy operation will retry and an idle run is checked in
        // stopRun's transaction. Check a holder before marking its fiber.
        if (
          expectedStart !== undefined &&
          holder?.kind !== 'busy' &&
          (holder || this.requests.has(runId))
        ) {
          const facts = yield* this.init.log.facts(runId);
          if (this.entries.get(runId) !== holder)
            return { kind: 'again', after: Effect.void };
          if (facts?.start?.commit !== expectedStart) return yield* changed();
        }
        if (this.closing) return { kind: 'done', took: this.interrupt(runId) };
        const claim = this.claimStop(runId, reason, cascade);
        if (claim.kind !== 'again') this.withdraw(runId);
        return claim;
      }),
      (claim): Effect.Effect<StopResult, StopError> => {
        switch (claim.kind) {
          case 'done':
            return Effect.succeed(claim.took ? 'took' : 'none');
          case 'again':
            return Effect.map(
              Effect.andThen(
                claim.after,
                this.stopping(target, reason, cascade),
              ),
              (took) => (took ? 'took' : 'none'),
            );
          // Its `run.stop` row, then the runs under it, then its fiber's
          // interruption. A stop the store refused still stops the work:
          // the fibers it reaches here are interrupted with no stop row, each
          // commits its cancelled end if the store takes one by then, and
          // the failure goes to the caller.
          case 'live':
            return record(claim.end ? 'end' : 'interrupt').pipe(
              Effect.andThen(under),
              Effect.onError(() =>
                cascade ? this.interruptUnder(runId) : Effect.void,
              ),
              Effect.ensuring(
                Effect.sync(() => claim.live.fiber.interruptUnsafe()),
              ),
              Effect.as('took' as const),
            );
          // No fiber here drives it: its end commits with its stop. No
          // rows: the launch has not registered yet.
          case 'ending':
            return record('end').pipe(
              Effect.flatMap((known): Effect.Effect<StopResult, StopError> => {
                if (known) return Effect.as(under, 'none');
                return expectedStart === undefined
                  ? Effect.succeed('no-rows')
                  : Effect.fail(changed());
              }),
            );
        }
      },
      (claim, exit) =>
        Effect.sync(() => {
          if (claim.kind === 'live') {
            const writing = claim.live.stop;
            if (Exit.isFailure(exit)) claim.live.stop = claim.prior;
            if (writing) this.pass(runId, writing);
          } else if (claim.kind === 'ending')
            // A run with no rows: its launch is refused when it arrives.
            this.pass(
              runId,
              claim.ending,
              Exit.isSuccess(exit) && exit.value === 'no-rows'
                ? { kind: 'pending' }
                : undefined,
            );
        }),
    ).pipe(Effect.map((result) => result === 'took'));
  }

  /** A user Stop also covers input accepted since the previous Stop.
   *  Serialize the writes without waiting for the run's cleanup. */
  private claimStop(
    runId: RunId,
    reason: RunStopReason,
    cascade: boolean,
  ): StopClaim {
    const entry = this.entries.get(runId);
    switch (entry?.kind) {
      case 'live': {
        const prior = entry.stop;
        if (prior) {
          if (reason !== 'user') return { kind: 'done', took: true };
          if (!Deferred.isDoneUnsafe(prior.done))
            return { kind: 'again', after: Deferred.await(prior.done) };
        }
        entry.stop = {
          kind: 'ending',
          reason: prior?.reason ?? reason,
          done: Deferred.makeUnsafe<void>(),
        };
        return {
          kind: 'live',
          live: entry,
          prior,
          end:
            entry.state.phase === 'opening' &&
            entry.state.failure !== undefined,
        };
      }
      case 'ending':
        return reason === 'user'
          ? { kind: 'again', after: Deferred.await(entry.done) }
          : { kind: 'done', took: false };
      case 'pending':
        return { kind: 'done', took: false };
      case 'busy':
        return cascade
          ? { kind: 'again', after: Deferred.await(entry.done) }
          : { kind: 'done', took: false };
    }
    if (!cascade) return { kind: 'done', took: false };
    // A launch is refused until the end is in.
    const ending: Ending = {
      kind: 'ending',
      done: Deferred.makeUnsafe<void>(),
    };
    this.entries.set(runId, ending);
    return { kind: 'ending', ending };
  }

  /** A stop of `runId` stops every run held here under it, at any depth,
   *  each with no cascade of its own (this one covers the whole tree). */
  private stopUnder(
    runId: RunId,
    reason: RunStopReason,
  ): Effect.Effect<void, StopError> {
    return Effect.suspend(() => {
      const before = this.held;
      return Effect.flatMap(this.heldUnder(runId), (held) => {
        if (!held.length) return Effect.void;
        return Effect.forEach(
          held,
          (child) => this.stopping(child, reason, false),
          {
            discard: true,
          },
        ).pipe(
          // A later child can start work while an earlier one is stopping.
          Effect.andThen(() =>
            before === this.held ? Effect.void : this.stopUnder(runId, reason),
          ),
        );
      });
    });
  }

  /** Interrupt every fiber held here under `runId`, writing nothing: a
   *  stop whose row the store refused. */
  private interruptUnder(runId: RunId): Effect.Effect<void> {
    return Effect.map(this.heldUnder(runId), (held) => {
      for (const child of held) child.fiber.interruptUnsafe();
    });
  }

  /** The session is closing: refuse every run started from here on, and
   *  interrupt the fiber of every run driven here. Nothing is written: a
   *  run the close cuts is left as its rows stand and reads as interrupted,
   *  resumable, at the next open, as after a crash. A run still opening is
   *  interrupted the same way, and its launch told the session is closing. */
  interruptAll(): void {
    if (this.session === 'open') this.session = 'closing';
    for (const [runId, entry] of this.entries) {
      // A launch that never started is refused from here on anyway.
      if (entry.kind === 'pending') this.entries.delete(runId);
      else if (entry.kind === 'live') entry.fiber.interruptUnsafe();
    }
  }

  /** Resolve once no fiber here drives `runId` (or any run). */
  awaitDrained(runId?: RunId): Effect.Effect<void> {
    return Effect.suspend(() => {
      const id = runId ?? this.held[0];
      const live = id === undefined ? undefined : this.get(id);
      return live ? Effect.as(live.drained, false) : Effect.succeed(true);
    }).pipe(Effect.repeat({ until: (drained) => drained }), Effect.asVoid);
  }

  // ----------------------------------------------------------------- close

  /** Drop every run at session disposal: the session's fiber set ends
   *  their fibers with its scope, and a fiber exiting then wakes nothing. */
  dispose(): void {
    this.session = 'disposed';
    for (const [runId, entry] of this.entries)
      if (entry.kind === 'live') this.entries.delete(runId);
    this.publishHeld([]);
  }
}

/**
 * A session's run registry: the launch door, the stops and the steps on an
 * inactive run, a loop's controls. Built by the session layer in the
 * session's scope and disposed when that scope closes (`sessionOwners.ts`);
 * the session's runs, its requests and the SDK's reads of it take it from
 * context. It never leaves the harness. A host holds a `LocalSession`.
 */
export class RunRegistry extends Context.Service<
  RunRegistry,
  SessionRunRegistry
>()('@texra-ai/worldline/session/RunRegistry') {}

/**
 * The services every step of an agent run reads on the way down: what the
 * run requires of the process and the services of the session it is
 * launched on.
 */
export type AgentRunServices = RunServices | SessionServices;

/** An activation that was over with no end of it in the store: its fiber
 *  left (the store refused its end, `cause`), or the session closed. */
export class RunEndMissing extends Schema.TaggedError<RunEndMissing>()(
  'RunEndMissing',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/**
 * The end of `runId`'s activation at `activation`, read once the activation
 * is over (its end or the next activation committed, or no fiber here holds
 * the run any more) and the session's view applied it, so a view read
 * afterwards includes it. Every wait for a run's end reads it here: a
 * host's handle on the activation and a parent's call awaiting its child.
 */
export const awaitRunEnd = Effect.fn('awaitRunEnd')(function* (
  runId: RunId,
  activation: CommitOrdinal,
) {
  const log = yield* SessionLog;
  const runs = yield* RunRegistry;
  // A later activation may already be live under this id. Check the
  // requested activation on subscribe and when this run crosses a boundary.
  const live = runs.get(runId);
  const [observed, unsaved] = live
    ? yield* Effect.raceFirst(
        log.changed({ runId, kind: 'lifecycle' }).pipe(
          // After the opening commit, a missing activation cannot be
          // supplied by a later run reusing the same id.
          Stream.filter((head) => head >= activation),
          Stream.mapEffect(() => log.facts(runId)),
          Stream.filter(
            (held) =>
              held?.activation?.commit !== activation || held.end !== null,
          ),
          Stream.runHead,
          Effect.map(
            (found) => [Option.getOrUndefined(found), undefined] as const,
          ),
        ),
        Effect.map(live.drained, (error) => [undefined, error] as const),
      )
    : [];
  // A notification already supplied the facts. Its null means deletion.
  // Read only if no notification arrived before the wait ended.
  const held = observed === undefined ? yield* log.facts(runId) : observed;
  const result = yield* readActivationResult(held, activation);
  if (result !== null) {
    yield* log.presented(result.at);
    return result;
  }
  const missing = `The outcome of run ${runId} could not be confirmed`;
  return yield* unsaved === undefined
    ? new RunEndMissing({ message: `${missing}.` })
    : new RunEndMissing({
        message: `${missing}: ${unsaved.message}`,
        cause: unsaved,
      });
});
