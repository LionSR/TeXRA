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
 * ({@link SessionRunRegistry.start}): the fiber opens the run (acquiring
 * its resources in a scope of its own and committing its first rows), then
 * runs it, then ends it, and its launcher only awaits what the opening
 * answers. A stop commits the run's `run.stop` row when it has rows, then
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
  Schema,
  type Scope,
  Stream,
} from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import { type EndError, stopRun } from '@agent/storage/runLifecycle';
import { readActivationResult } from '@agent/storage/runOwnership';
import { logFailure } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import {
  type CommitOrdinal,
  type RunId,
  type RunStopReason,
  runNoun,
} from '@shared/schemas';
import { DatabaseAggregateClosed, RunChanged } from '@shared/session/database';
import { runActionRefusal } from '@shared/session/runActions';
import type { RunView } from '@shared/session/sessionView';
import type { SessionEventsShape } from '@shared/session/sessionEvents';
import {
  RunActive,
  Rejected,
  Unavailable,
  type RequestError,
} from '@shared/session/runtimeRequest';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { ensureError } from '@utils/errors/errorMessage';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';

import type { LiveRun, RunControls, RunsShape } from './runs';
import type { RunServices } from './ToolServices';
import type { SessionServices } from './rootLaunch';

const CHANNEL = 'RunRegistry';

/** A launch already has the run here: the one rejection for that fact. Hosts
 *  word it from `message`; a resume joins the launch through
 *  {@link SessionRunRegistry.startOrJoin} when it can. */
export class RunLive extends Schema.TaggedError<RunLive>()('RunLive', {
  runId: Schema.String,
}) {
  override readonly message = `Run is already running: ${this.runId}`;
}

/**
 * The provider API-key variables a launch brought, by variable name
 * (`StartInput.apiKeys`), provided where the session starts or resumes
 * the run. The registry carries the launcher's onto the run's fiber, so a
 * child it starts or resumes from its tool calls, and a leftover child it
 * resumes, opens with them; a sweep with no launch behind it has none.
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

/** The services the session captured for its run work before its
 *  registry existed: every service a run reads but the registry, which
 *  the registry gives each piece of that work itself. */
type CapturedServices = Exclude<AgentRunServices, RunRegistry>;

/** What the session hands its runs. They read a run's parent from the
 *  session's log and keep no copy of their own. */
interface RunRegistryInit {
  /** The session's log: each run's parent edge. */
  readonly log: SessionLog['Service'];
  /** Remove one tree, provided the same run still owns its root. */
  readonly removeRun: SessionEventsShape['removeRun'];
  /** Tell the session's view which runs are driven here (`runsHere`),
   *  called with the whole set as a fiber is forked or exits. */
  readonly runsHere: (runIds: readonly RunId[]) => void;
  /** Run `effect` in the caller's fiber on the session's context, never
   *  the caller's: a stop's rows, a resume's join. A tool call's fiber
   *  would offer that call's run services. */
  readonly inSession: <A, E>(
    effect: Effect.Effect<A, E, CapturedServices>,
  ) => Effect.Effect<A, E>;
  /** Fork on the session's context and for its lifetime. */
  readonly fork: <A, E>(
    effect: Effect.Effect<A, E, CapturedServices>,
    options?: Effect.RunOptions,
  ) => Fiber.Fiber<A, E>;
  /** The session's launch for committed input on an idle run. */
  readonly resumeForInput: (
    runId: RunId,
  ) => Effect.Effect<void, never, RunRegistry>;
}

type AnyFiber = Fiber.Fiber<unknown, unknown>;

/** The fiber driving the run here, from the launch's first step (its
 *  opening included) until it exits. */
interface Live<O = unknown> extends LiveRun {
  readonly runId: RunId;
  readonly kind: 'live';
  readonly fiber: AnyFiber;
  /** Resolves once the run's opening answered its launcher, whichever way:
   *  a resume of a run still opening joins it through this. */
  readonly opened: Effect.Effect<void>;
  /** A failed opening still holds its id while its resources close. A
   *  stop arriving then must record the end itself. */
  openingFailure?: Cause.Cause<O>;
  /** A committed report can outlive a failure releasing the run's resources. */
  delivered?: readonly RunId[];
  /** Before the first commit the database has no parent edge to follow. */
  readonly openingParent: RunId | undefined;
  /** Available with the activation, until its loop exits. */
  controls: RunControls | undefined;
  /** Its stop: the reason asked, read again if the stop cut the run's
   *  opening, and whether its rows are in. With rows still committing, the
   *  fiber exiting holds a launch off until they are; a second stop
   *  records nothing, so the first one's reason stands. */
  stop: { readonly reason: RunStopReason; committed: boolean } | null;
}

/** A stop's rows commit for a run no fiber here drives, its end among
 *  them, or for one whose fiber exited as they did: a launch is refused
 *  meanwhile, a second stop records nothing, and a file operation waits
 *  for `done`. */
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
  | { readonly kind: 'live'; readonly live: Live; readonly end: boolean }
  | { readonly kind: 'ending'; readonly ending: Ending };

/** How a stop went: a fiber here took it, none did, or none did and the
 *  run had no rows to record it on. */
type StopResult = 'took' | 'none' | 'no-rows';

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
export class SessionRunRegistry implements RunsShape {
  /** Each run id's state here. */
  private readonly entries = new Map<RunId, RunEntry>();
  /** The immutable list last given to the session. A launch or exit
   *  replaces it, even when a run starts again under the same id. */
  private held: readonly RunId[] = Object.freeze([]);

  // A message can arrive while a child is opening. Neither waits on
  // the other, and each queue leaves with its last operation.
  private readonly sends = new Map<RunId, PerKeyLane>();
  private readonly openings = new Map<RunId, PerKeyLane>();

  /** Accept one message at a time for this run, through the commit. */
  withSend(runId: RunId) {
    return withPerKeyLane(this.sends, runId);
  }

  /** Serialize a check on a parent's children with the opening it allows.
   *  The child holds the permit even if the caller leaves during its opening. */
  withChildOpening(parent: RunId) {
    return withPerKeyLane(this.openings, parent);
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

  /** `effect` on this session's context, its runs included
   *  (`RunRegistryInit.inSession`). */
  inSession<A, E>(
    effect: Effect.Effect<A, E, AgentRunServices>,
  ): Effect.Effect<A, E> {
    return this.init.inSession(this.provided(effect));
  }

  /** `effect` with this registry as its session's runs. */
  private provided<A, E>(
    effect: Effect.Effect<A, E, AgentRunServices>,
  ): Effect.Effect<A, E, CapturedServices> {
    return Effect.provideService(effect, RunRegistry, this);
  }

  /** The runs opening or running here, in registration order. */
  readonly heldIds = () => this.held;

  /** The controls and exit of a run this process holds. */
  get(runId: RunId): LiveRun | undefined {
    const entry = this.entries.get(runId);
    return entry?.kind === 'live' ? entry : undefined;
  }

  /** The live descendants of `runId`, through any ended runs. If a
   *  launch or exit races the read, check the new set. */
  private heldUnder(runId: RunId): Effect.Effect<readonly RunId[]> {
    return Effect.suspend(() => {
      const held = this.held;
      // A child opening when this read starts may register meanwhile.
      // Its parent names the same branch on either side of that commit.
      const branches = held.map((id) => {
        if (id === runId) return id;
        const entry = this.entries.get(id);
        return entry?.kind === 'live' ? (entry.openingParent ?? id) : id;
      });
      const candidates = new Set(branches);
      candidates.delete(runId);
      if (!candidates.size)
        return Effect.succeed(held.filter((id) => id !== runId));
      return this.init.log.descendants(runId, [...candidates]).pipe(
        Effect.orDie,
        Effect.flatMap((below) => {
          if (this.held !== held) return this.heldUnder(runId);
          const under = new Set([runId, ...below]);
          return Effect.succeed(
            held.filter(
              (id, index) => id !== runId && under.has(branches[index] ?? id),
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
        new Rejected({ reason: runActionRefusal(run, 'delete') }),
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
        if (marker) return marker.runIds;
      }
    }).pipe(
      Effect.mapError((error): RequestError => {
        if (error instanceof RunLive) return new RunActive({ runId });
        const noun = runNoun(run);
        return new Unavailable({
          runId,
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
    this.init.runsHere(this.held);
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

  /**
   * The one launch door: every run starts here, as a fiber of its own
   * forked under the run's id on the session's context, in the one step
   * that checks it may: a run already driven here, or one whose stop's
   * rows are still committing, refuses the launch with `RunLive`; a stop
   * asked of the id before any launch reached it, with `RunStopped`; a
   * file operation holding the run makes the launch wait for it. The fiber
   * opens the run in a scope it owns, runs it and ends it ({@link Launch}),
   * with the launcher's `LaunchKeys` and the workspace's environment, read
   * once as it opens; the launch answers what the opening answered, or why
   * it failed. An interruption of the launcher leaves the run to its own
   * fiber, which a stop reaches. A stop that cuts the
   * opening refuses the launch (`RunStopped`), and the run ends on the rows
   * the opening had committed, if any. A fresh child names its parent so
   * a stop reaches it even before the store records that edge.
   */
  start<A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ): Effect.Effect<A, O | LaunchRejection> {
    return Effect.flatMap(
      LaunchKeys,
      (keys): Effect.Effect<A, O | LaunchRejection> => {
        const refused = this.closedRejection();
        if (refused) return Effect.fail(refused);
        const entry = this.entries.get(runId);
        switch (entry?.kind) {
          case 'live':
          case 'ending':
            return Effect.fail(new RunLive({ runId }));
          case 'busy':
            return Effect.andThen(
              Deferred.await(entry.done),
              this.start(runId, launch, parent),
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
          this.provided(program).pipe(Effect.provideService(LaunchKeys, keys)),
          // Even a stop before the first step must reach endUnopened.
          { uninterruptible: true },
        );
        const live: Live<O> = {
          kind: 'live',
          runId,
          fiber,
          opened: Effect.asVoid(Effect.exit(Deferred.await(answer))),
          drained: Effect.map(Fiber.await(fiber), (exit) =>
            Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
              ? ensureError(exit.cause)
              : undefined,
          ),
          get openingParent() {
            return Deferred.isDoneUnsafe(answer) ? undefined : parent;
          },
          controls: undefined,
          stop: null,
        };
        this.entries.set(runId, live);
        this.publishHeld([...this.held, runId]);
        fiber.addObserver((exit) => this.leave(live, answer, exit));
        Deferred.doneUnsafe(registered, Effect.succeed(live));
        return Deferred.await(answer);
      },
    );
  }

  /**
   * A concurrent resume joins the opening that won this id. If that run
   * already committed its end, wait for the fiber to leave and try again.
   * A stop, a failed opening or an unreadable activation cannot be joined.
   */
  startOrJoin<O, E>(
    runId: RunId,
    launch: Launch<CommitOrdinal, O, E>,
  ): Effect.Effect<CommitOrdinal, O | LaunchRejection> {
    return Effect.gen({ self: this }, function* () {
      for (;;) {
        const answer = yield* this.start(runId, launch).pipe(
          Effect.catchIf(
            (error): error is RunLive => error instanceof RunLive,
            Effect.succeed,
          ),
        );
        if (!(answer instanceof RunLive)) return answer;
        const entry = this.entries.get(runId);
        if (entry?.kind !== 'live') return yield* answer;
        yield* entry.opened;
        const held = this.get(runId);
        if (!held) return yield* answer;
        if (held !== entry) continue;
        const facts = yield* this.inSession(this.init.log.facts(runId)).pipe(
          Effect.catch((error) =>
            logFailure(
              CHANNEL,
              `Could not read run ${runId} to join its opening; the resume is refused.`,
            )(error).pipe(Effect.as(null)),
          ),
        );
        if (!facts?.activation) return yield* answer;
        if (facts.end === null) return facts.activation.commit;
        yield* held.drained;
      }
    });
  }

  /**
   * A live run checks its input again as it leaves. Recheck the holder
   * after the read, since another caller can resume it meanwhile. The
   * wake belongs to this session and takes only the sending client's
   * keys, never those of another run that happened to send the message.
   */
  wakeIfOwed(runId: RunId, keys: Readonly<Record<string, string>> = {}) {
    return Effect.gen({ self: this }, function* () {
      if (this.get(runId) !== undefined) return;
      const owed = yield* (yield* Inbox).owesResume(runId);
      if (!owed || this.get(runId) !== undefined) return;
      this.init.fork(
        this.provided(this.init.resumeForInput(runId)).pipe(
          Effect.provideService(LaunchKeys, keys),
        ),
      );
    });
  }

  /** Wake the recipients of this end only after its run leaves. */
  wakeOnExit(runId: RunId, recipients: readonly RunId[]): void {
    const entry = this.entries.get(runId);
    if (entry?.kind === 'live') entry.delivered = recipients;
  }

  /** The run's fiber exited: the run leaves here, a run that opened is
   *  woken for the input it may be owed, and a launch whose run did not
   *  open is told why (`notOpened`). */
  private leave<A, O>(
    live: Live<O>,
    answer: Deferred.Deferred<A, O | LaunchRejection>,
    exit: Exit.Exit<unknown, unknown>,
  ): void {
    const { runId } = live;
    const opened = Deferred.isDoneUnsafe(answer);
    if (this.entries.get(runId) === live) {
      // A stop still committing holds a launch off until its rows are in.
      if (live.stop !== null && !live.stop.committed)
        this.entries.set(runId, {
          kind: 'ending',
          done: Deferred.makeUnsafe<void>(),
        });
      else this.entries.delete(runId);
      const remaining = [...this.held];
      remaining.splice(remaining.indexOf(runId), 1);
      this.publishHeld(remaining);
      if (opened)
        this.init.fork(
          Effect.gen({ self: this }, function* () {
            // Check the parent even if it awaited the call. The end's
            // transaction names the other recipients of its report.
            const view = yield* SessionViewAccess;
            yield* view.latest;
            const parent = view.record(runId)?.start?.parent?.id;
            yield* this.wakeIfOwed(runId);
            if (parent !== undefined) yield* this.wakeIfOwed(parent);
            for (const recipient of live.delivered ?? [])
              if (recipient !== parent && recipient !== runId)
                yield* this.wakeIfOwed(recipient);
          }),
        );
    }
    // Once the run has left: a launcher told the run did not open finds
    // the id free.
    if (!opened)
      Deferred.doneUnsafe(
        answer,
        Exit.failCause(this.notOpened(runId, live.openingFailure, exit)),
      );
  }

  /** Why a run's fiber exited before its opening answered, as its launch
   *  is told: the opening's own failure, or, cut by an interruption, the
   *  session's close or a stop. A fiber that died before its opening ended
   *  dies the same way: a run's fiber fails with nothing typed until its
   *  opening has answered. */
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
          live.openingFailure = opened.cause;
          return Effect.andThen(
            this.endUnopened(live),
            Effect.failCause(opened.cause),
          );
        }
        // A caller can issue a command as soon as the answer wakes it.
        const { value } = opened;
        live.controls = value.controls;
        return Effect.andThen(
          Deferred.succeed(answer, value.answer),
          value.run(() => {
            live.controls = undefined;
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
    return this.inSession(stopRun(runId, stop.reason, true)).pipe(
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

  /** Interrupt the fiber driving `runId` here, writing nothing: a caller
   *  that let go of the run it awaited (an in-band call, a handle). The
   *  run ends cancelled through its lifecycle, with no reason. Answers
   *  whether a fiber here took it. */
  interrupt(runId: RunId): boolean {
    const entry = this.entries.get(runId);
    if (entry?.kind !== 'live') return false;
    entry.fiber.interruptUnsafe();
    return true;
  }

  /**
   * Stop a run (`RunsShape.stop`). Its `run.stop` row first, so a child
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
  stop(runId: RunId, reason: RunStopReason): Effect.Effect<boolean, EndError> {
    return Effect.suspend(() =>
      this.closing
        ? Effect.succeed(this.interrupt(runId))
        : this.stopping(runId, reason, true),
    );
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
    runId: RunId,
    reason: RunStopReason,
    cascade: boolean,
  ): Effect.Effect<boolean, EndError> {
    const under = cascade ? this.stopUnder(runId, reason) : Effect.void;
    return Effect.acquireUseRelease(
      Effect.sync(() => this.claimStop(runId, reason, cascade)),
      (claim): Effect.Effect<StopResult, EndError> => {
        switch (claim.kind) {
          case 'done':
            return Effect.succeed(claim.took ? 'took' : 'none');
          case 'again':
            return Effect.map(
              Effect.andThen(
                claim.after,
                this.stopping(runId, reason, cascade),
              ),
              (took) => (took ? 'took' : 'none'),
            );
          // Its `run.stop` row, then the runs under it, then its fiber's
          // interruption. A stop the store refused still stops the work:
          // the fibers it reaches here are interrupted with no row, so the
          // runs read as interrupted at their next open, and the failure
          // goes to the caller.
          case 'live':
            return this.inSession(stopRun(runId, reason, claim.end)).pipe(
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
            return this.inSession(stopRun(runId, reason, true)).pipe(
              Effect.tap((known) => (known ? under : Effect.void)),
              Effect.map((known) => (known ? 'none' : 'no-rows')),
            );
        }
      },
      (claim, exit) =>
        Effect.sync(() => {
          if (claim.kind === 'live') {
            const entry = this.entries.get(runId);
            // Committed, it holds until the fiber it interrupted ends; one
            // that failed can be asked again.
            if (entry === claim.live)
              claim.live.stop = Exit.isSuccess(exit)
                ? { reason, committed: true }
                : null;
            // The fiber exited as the rows committed: what waited for them
            // goes on.
            else if (entry?.kind === 'ending') this.pass(runId, entry);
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

  /** A stop's first step: what the run's state here makes of it, marked on
   *  the run so a second stop records nothing and a launch waits. */
  private claimStop(
    runId: RunId,
    reason: RunStopReason,
    cascade: boolean,
  ): StopClaim {
    const entry = this.entries.get(runId);
    switch (entry?.kind) {
      case 'live':
        if (entry.stop !== null) return { kind: 'done', took: true };
        entry.stop = { reason, committed: false };
        return {
          kind: 'live',
          live: entry,
          end: entry.openingFailure !== undefined,
        };
      case 'ending':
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
  ): Effect.Effect<void, EndError> {
    return Effect.suspend(() => {
      const before = this.held;
      return Effect.flatMap(this.heldUnder(runId), (held) => {
        if (!held.length) return Effect.void;
        return Effect.forEach(held, (id) => this.stopping(id, reason, false), {
          discard: true,
        }).pipe(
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
      for (const id of held) this.interrupt(id);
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
 * context. It never leaves the harness: a host holds a `LocalSession`. Code
 * that only stops runs or reads what is held here takes it as a
 * {@link RunsShape}.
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
  const unsaved = live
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
          Effect.as(undefined),
        ),
        live.drained,
      )
    : undefined;
  const result = yield* readActivationResult(runId, activation);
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
