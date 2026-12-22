/**
 * The session's runs: the fibers this process drives, one per run, and what
 * a stop does with them.
 *
 * The registry's state is one entry per run id it knows (`RunEntry`), held
 * in transactional references. "Does this process run it" is one question,
 * is it live here ({@link SessionRuns.get}), which a launch, a stop, a
 * deletion and follow-up routing all ask, and which the session's view reads
 * as `runsHere`. Whoever must wait for an id (a launch behind a file
 * operation, a stop behind the stop before it) retries its transaction when
 * the entry it read changes.
 *
 * A run is its fiber from the launch's first step
 * ({@link SessionRuns.register}): the fiber opens the run (acquiring its
 * resources in a scope of its own and committing its first rows), then runs
 * it, then ends it, and gives the id up as its last step. A launcher
 * awaiting its child can release that fiber. A stop commits the run's
 * `run.stop` row when it has rows, then the stops of every run held here
 * under it (by the stored parent edges, through an ended run between them),
 * then interrupts its fiber, whose end reads the reason from that row; a run
 * whose opening the stop cut ends on the rows that opening committed, and a
 * run no fiber here drives ends in the batch that records the stop.
 */

import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  type Fiber,
  Option,
  Schema,
  Scope,
  Stream,
  TxHashMap,
  TxHashSet,
  TxRef,
} from 'effect';

import { type EndError, stopRun } from '@agent/storage/runLifecycle';
import { readActivationResult } from '@agent/storage/runOwnership';
import { logFailure } from '@logger/effectLog';
import { SessionRoots } from '@platform/workspaceRoots';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import {
  type CommitOrdinal,
  type ModelRetry,
  type RunId,
  type RunStopReason,
  runNoun,
} from '@shared/schemas';
import {
  DatabaseAggregateClosed,
  type DatabaseReadFailed,
  type DatabaseWriteFailed,
  RunChanged,
} from '@shared/session/database';
import { runActionRejection } from '@shared/session/runActions';
import type { RunView } from '@shared/session/sessionView';
import type { RowOf } from '@shared/session/runRowsShape';
import {
  RunActive,
  Rejected,
  Unavailable,
  type RequestError,
} from '@shared/session/runtimeRequest';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { SessionEvents } from '@shared/session/sessionEvents';
import { ensureError } from '@utils/errors/errorMessage';

import { dieOfForeignInterrupt } from './causeReading';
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

/** The keys a user's message brought, for the run that existed when it was
 *  accepted. They travel only with the resume that message starts. */
export interface MessageKeys {
  readonly createdAt: CommitOrdinal;
  readonly values: Readonly<Record<string, string>>;
}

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

/** Why a launch is refused before or as its run opens. */
export type LaunchRejection = RunLive | RunAdmissionClosed | RunStopped;

type StopError = EndError | Unavailable;

/** Opening a run on its own fiber produces just the answer for its
 *  caller and the work the session keeps after the caller leaves. */
export type Launch<A, O, E> = Effect.Effect<
  {
    readonly answer: A;
    readonly controls?: RunControls;
    /** The run to its end. `left` runs once its loop reads no more. */
    readonly run: (
      left: Effect.Effect<void>,
    ) => Effect.Effect<unknown, E, AgentRunServices>;
  },
  O,
  AgentRunServices | Scope.Scope
>;

/** The registry masks interruption between opening and recording the end.
 *  Only the work itself is interruptible. The end receives every exit, whose
 *  interrupt is always the run's own. */
export const openedRun = <A, B, E, F>(
  answer: A,
  run: Effect.Effect<B, E, AgentRunServices>,
  end: (exit: Exit.Exit<B, E>) => Effect.Effect<unknown, F, AgentRunServices>,
  controls?: RunControls,
) => ({
  answer,
  controls,
  run: (left: Effect.Effect<void>) =>
    Effect.interruptible(dieOfForeignInterrupt(run)).pipe(
      Effect.exit,
      Effect.tap(left),
      Effect.flatMap(end),
    ),
});

/** What a live run is doing, which its fiber and the stops of it change. */
interface LiveState {
  /** `failed`: the opening did, and its resources are closing. */
  readonly phase: 'opening' | 'failed' | 'running' | 'ending';
  readonly controls: RunControls | undefined;
  /** The first reason stands. */
  readonly stop: RunStopReason | null;
  /** The stop whose rows are being committed, and the reason that stood
   *  before it. The run keeps its id until they are in. */
  readonly recording: {
    readonly by: symbol;
    readonly prior: RunStopReason | null;
  } | null;
  /** The runs its end reported to, which wake as it leaves. */
  readonly reportedTo: readonly RunId[];
}

/** The fiber driving a run here, from the launch's first step (its opening
 *  included) until its last. */
interface Live extends LiveRun {
  readonly kind: 'live';
  readonly runId: RunId;
  /** The parent a fresh child's launcher names: the store has no edge to
   *  follow before the opening commits. */
  readonly parent: RunId | undefined;
  readonly fiber: Deferred.Deferred<Fiber.Fiber<unknown, unknown>>;
  readonly state: TxRef.TxRef<LiveState>;
}

/** Something other than a fiber has the id: the `stop` of a run nothing
 *  here drives, until its end is in, or a file `operation` or a deletion.
 *  A launch is refused by the first and waits for the second. */
interface Hold {
  readonly kind: 'stop' | 'operation';
  readonly by: symbol;
  /** What stands of the id once this lets it go. */
  readonly after: Stopped | undefined;
}

/** A stop asked of a run id with nothing here and no rows yet: a launch
 *  whose caller minted the id and has not reached the registry. Its launch
 *  is refused when it does (`RunStopped`), so the stop is not lost. Kept
 *  until that launch or the session's close. */
interface Stopped {
  readonly kind: 'stopped';
}

/** One run id's state here. An id with no entry is a run nothing here
 *  holds. */
type RunEntry = Stopped | Hold | Live;

const liveIn = (entry: RunEntry | undefined) =>
  entry?.kind === 'live' ? entry : undefined;

/** Nothing here drives the run or works on it. */
const isFree = (entry: RunEntry | undefined) =>
  entry === undefined || entry.kind === 'stopped';

/** The run a stop is asked of: whatever holds the id, one fiber (`live`),
 *  or the run a listing showed (`createdAt`). */
interface StopTarget {
  readonly runId: RunId;
  readonly live?: Live;
  readonly createdAt?: CommitOrdinal;
}

/** A launcher's claim on this fiber, through its opening and its run. */
interface Claim<A, O> {
  readonly answer: Effect.Effect<A, O | LaunchRejection>;
  readonly release: Effect.Effect<void>;
}

/** A wake as the session's resumes take it up. */
export interface Woken {
  readonly id: RunId;
  readonly keys: MessageKeys | undefined;
  /** Whether another client's message arrived since: its keys go first. */
  readonly superseded: Effect.Effect<boolean>;
}

/** What the session hands its registry. */
interface RunRegistryInit {
  /** What every run started here reads. Read when a run starts: the
   *  session builds some of it over this registry. */
  readonly services: Effect.Effect<Context.Context<SessionServices>>;
  /** Delete the tree of the run `startCommit` started, and its files. The
   *  step `exclusively` is handed runs while no launch drives the tree. */
  readonly removeRun: (
    id: RunId,
    startCommit: CommitOrdinal,
    exclusively: <A, E>(
      step: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E | RunLive>,
  ) => Effect.Effect<
    RowOf<'run.removed'>,
    | RunLive
    | DatabaseAggregateClosed
    | DatabaseReadFailed
    | DatabaseWriteFailed
    | RunChanged
  >;
}

/** A session's runs, as its services and the SDK's reads of it hold them. */
interface SessionRuns {
  /** The runs opening or running here, in registration order. */
  readonly heldIds: () => readonly RunId[];
  /** The controls and exit of a run this process holds. */
  readonly get: (runId: RunId) => LiveRun | undefined;
  /** Whether the session is closing or closed: a run its close interrupts
   *  is left as its rows stand, with no stop and no end. */
  readonly closing: Effect.Effect<boolean>;
  /** Launch a run and wait for its opening. The run belongs to the session. */
  readonly start: <A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ) => Effect.Effect<A, O | LaunchRejection>;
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
  readonly register: <A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ) => Effect.Effect<Claim<A, O>, LaunchRejection>;
  /**
   * Stop a run. Its `run.stop` row first, so a child
   * registering under it meanwhile is refused (`registrationRows`) and none
   * escapes; then every run held here under it, at any depth; then the
   * interruption of the fiber driving it here. A run no fiber drives here
   * gets its end in the same batch as the stop. A run still opening is
   * stopped the same way: its row if it has rows yet, then its fiber's
   * interruption, which refuses its launch; rows its opening committed
   * meanwhile end with the stop. A run whose id has nothing here and no rows
   * yet is a launch still on its way, refused when it arrives. A run a file
   * operation holds is stopped once the operation ends. A stop whose row the
   * store refuses still interrupts the fibers it reaches here and fails with
   * the store's error. A closing session records no stop: the fiber is
   * interrupted and the run left as its rows stand. Answers whether a fiber
   * here took the stop.
   */
  readonly stop: (
    run: RunId | Pick<RunView, 'id' | 'createdAt'>,
    reason: RunStopReason,
  ) => Effect.Effect<boolean, StopError>;
  /** Interrupt the current holder without recording a stop. A closing
   *  session leaves unfinished work available for the next open. */
  readonly interrupt: (runId: RunId) => Effect.Effect<boolean>;
  /** Delete the listed run and return the ids removed with it. Its creation
   *  commit identifies the exact run the caller saw, even if a later one
   *  reuses its id. A held descendant protects its ancestors. */
  readonly remove: (
    run: RunView,
  ) => Effect.Effect<readonly RunId[], RequestError>;
  /**
   * `operation` on `runId` while no launch here drives it or any run under
   * it, and none starts meanwhile (a launch arriving waits for the
   * operation); `RunLive` if one does. A deletion's or a file operation's
   * step on the run, exclusive with its launch for the operation's whole
   * lifetime. One arriving while a stop's rows commit for the run waits
   * for them.
   */
  readonly withInactiveRun: <A, E, R>(
    runId: RunId,
    operation: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | RunLive, R>;
  /** Ask for an activation of `id`, for the caller's scope: where the log
   *  stood and who held the id as it asked, and the signal that a stop of
   *  the run withdrew the request, which it does even while the request
   *  still waits to register. A later caller is not withdrawn by it. */
  readonly resumeRequest: (id: RunId) => Effect.Effect<
    {
      readonly through: CommitOrdinal;
      readonly holder: LiveRun | undefined;
      readonly stopped: Effect.Effect<void>;
    },
    never,
    Scope.Scope
  >;
  /** `id`'s queue received a message, with the keys its client sent. A
   *  running loop reads its own queue. Any other run is opened once nothing
   *  here holds it ({@link openWoken}). */
  readonly wake: (id: RunId, keys?: MessageKeys) => Effect.Effect<void>;
  /** Wait out `pause` before a run's failed model call is sent again, the
   *  view showing `retry` meanwhile. */
  readonly retrying: (
    retry: ModelRetry,
    pause: Effect.Effect<void>,
  ) => Effect.Effect<void>;
  /** The end of `sender` queued its report on `recipients`, which wake once
   *  the sender has given up its id. */
  readonly reported: (
    sender: RunId,
    recipients: readonly RunId[],
  ) => Effect.Effect<void>;
  /** Hand `open` each run asked for by {@link wake}, once nothing here holds
   *  it and one resume at a time per run, for as long as the caller lives.
   *  It answers whether another launch took the id first: a wake that launch
   *  does not serve is then asked again. */
  readonly openWoken: <R>(
    open: (woken: Woken) => Effect.Effect<boolean, never, R>,
  ) => Effect.Effect<never, never, R | Scope.Scope>;
  /** Take the first name `nameAt` gives, counting from 0, that no run of
   *  `root`'s conversation is called. `listed` reads the names of its stored runs, once: a name is
   *  taken from here on, before its run has rows, so two launches at once
   *  never share one. */
  readonly takeName: (
    root: RunId,
    nameAt: (index: number) => string,
    listed: () => Iterable<string>,
  ) => Effect.Effect<string>;
  /** The session is closing: refuse every run started from here on, and
   *  interrupt the fiber of every run driven here. Nothing is written: a
   *  run the close cuts is left as its rows stand and reads as interrupted,
   *  resumable, at the next open, as after a crash. A run still opening is
   *  interrupted the same way, and its launch told the session is closing. */
  readonly interruptAll: Effect.Effect<void>;
  /** Resolve once no fiber here drives `runId` (or any run). */
  readonly awaitDrained: (runId?: RunId) => Effect.Effect<void>;
}

const makeRuns = Effect.fnUntraced(function* ({
  services,
  removeRun,
}: RunRegistryInit): Effect.fn.Return<
  SessionRuns,
  never,
  SessionLog | SessionEvents | SessionViewAccess | RunServices | Scope.Scope
> {
  const log = yield* SessionLog;
  const view = yield* SessionViewAccess;
  const events = yield* SessionEvents;
  const session = yield* TxRef.make<'open' | 'closing' | 'disposed'>('open');
  const entries = yield* TxRef.make<ReadonlyMap<RunId, RunEntry>>(new Map());
  /** The callers waiting to resume a run, each until it leaves or a stop
   *  withdraws it. */
  const requests = yield* TxHashMap.empty<symbol, RunId>();
  /** The runs whose queue may hold what starts their reader, each with the
   *  keys of the newest user message that asked. */
  const wakes = yield* TxHashMap.empty<RunId, MessageKeys | undefined>();
  /** The runs a wake is resuming, one resume at a time each. */
  const waking = yield* TxHashSet.empty<RunId>();
  /** The names taken in each conversation, by its root's id. */
  const names = yield* TxHashMap.empty<RunId, ReadonlySet<string>>();
  /** The process services a run reads, and the scope its fiber lives in. */
  const process = yield* Effect.context<RunServices>();
  const fibers = yield* Scope.fork(yield* Scope.Scope, 'parallel');

  // --------------------------------------------------------------- entries

  const entryOf = (runId: RunId) =>
    Effect.map(TxRef.get(entries), (held) => held.get(runId));
  /** An id it already has keeps its place, so the runs stay in the order
   *  they registered in. */
  const setEntry = (runId: RunId, entry: RunEntry | undefined) =>
    TxRef.update(entries, (held) => {
      const next = new Map(held);
      if (entry === undefined) next.delete(runId);
      else next.set(runId, entry);
      return next;
    });
  const liveOf = (runId: RunId) => Effect.map(entryOf(runId), liveIn);
  const allLive = Effect.map(TxRef.get(entries), (held) =>
    [...held.values()].flatMap((entry) => liveIn(entry) ?? []),
  );
  const change = (live: Live, part: Partial<LiveState>) =>
    TxRef.update(live.state, (state) => ({ ...state, ...part }));

  const heldIds = () =>
    [...entries.value.values()].flatMap((entry) => liveIn(entry)?.runId ?? []);

  /** Tell the view the runs held here, as a run enters (before its opening
   *  commits, so the view shows it held by the time its rows apply) and as
   *  it leaves. */
  const publishHeld = events.setLocal(() => ({ runsHere: heldIds() }));

  const retrying: SessionRuns['retrying'] = (retry, pause) => {
    const show = (shown: readonly ModelRetry[]) =>
      events.setLocal(() => ({
        retrying: [
          ...(events.local().retrying ?? []).filter(
            ({ runId }) => runId !== retry.runId,
          ),
          ...shown,
        ],
      }));
    return Effect.acquireUseRelease(
      show([retry]),
      () => pause,
      () => show([]),
    );
  };

  /** Let go of what `by` holds of `runId`, if it still does: a hold, or the
   *  claim of a stop on its live run, whose reason stands unless the stop
   *  `failed`. */
  const letGo = Effect.fnUntraced(function* (
    runId: RunId,
    by: symbol,
    failed = false,
  ) {
    const entry = yield* entryOf(runId);
    if (entry?.kind === 'live')
      yield* TxRef.update(entry.state, (state) =>
        state.recording?.by !== by
          ? state
          : {
              ...state,
              stop: failed ? state.recording.prior : state.stop,
              recording: null,
            },
      );
    else if (entry?.kind !== 'stopped' && entry?.by === by)
      yield* setEntry(runId, entry.after);
  }, Effect.tx);

  /** Why this registry takes no run work, or `undefined` while it does. */
  const closedRejection = Effect.map(TxRef.get(session), (state) =>
    state === 'open'
      ? undefined
      : new RunAdmissionClosed({
          message: `Cannot register run work ${state === 'disposed' ? 'after session disposal' : 'while closing'}.`,
        }),
  );

  /** The live descendants of `runId`, through any ended runs. */
  const heldUnder = Effect.fnUntraced(function* (runId: RunId) {
    const held = (yield* allLive).filter((live) => live.runId !== runId);
    // The store has no parent edge yet for a run still opening: its
    // launcher's branch stands for it.
    const branches = yield* Effect.forEach(held, (live) =>
      Effect.map(TxRef.get(live.state), ({ phase }) =>
        phase === 'opening' || phase === 'failed'
          ? (live.parent ?? live.runId)
          : live.runId,
      ),
    );
    const candidates = [...new Set(branches)].filter((id) => id !== runId);
    if (candidates.length === 0) return held;
    const under = new Set([
      runId,
      ...(yield* Effect.orDie(log.descendants(runId, candidates))),
    ]);
    return held.filter((live, index) =>
      under.has(branches[index] ?? live.runId),
    );
  }, Effect.tx);

  // ----------------------------------------------------------------- wakes

  const wake: SessionRuns['wake'] = Effect.fnUntraced(function* (id, keys) {
    if ((yield* TxRef.get(session)) !== 'open') return;
    const live = yield* liveOf(id);
    if (live) {
      const { phase, stop } = yield* TxRef.get(live.state);
      if (phase === 'running' && stop === null) return;
    }
    yield* TxHashMap.modifyAt(wakes, id, (asked) =>
      Option.some(keys ?? Option.getOrUndefined(asked)),
    );
  }, Effect.tx);

  /** The next run asked for that nothing here holds or already resumes. */
  const nextWoken = Effect.gen(function* () {
    for (const [id, keys] of yield* TxHashMap.entries(wakes)) {
      if (!isFree(yield* entryOf(id)) || (yield* TxHashSet.has(waking, id)))
        continue;
      yield* TxHashMap.remove(wakes, id);
      yield* TxHashSet.add(waking, id);
      return {
        id,
        keys,
        superseded: Effect.map(
          TxHashMap.get(wakes, id),
          (asked) => Option.getOrUndefined(asked) !== undefined,
        ),
      } satisfies Woken;
    }
    return yield* Effect.txRetry;
  }).pipe(Effect.tx);

  /** The resume of `woken` is over, or gave way to another launch. */
  const finishWoken = Effect.fnUntraced(function* (
    { id, keys }: Woken,
    gaveWay: boolean,
  ) {
    yield* TxHashSet.remove(waking, id);
    if (!gaveWay) return;
    const asked = yield* TxHashMap.get(wakes, id);
    yield* wake(id, Option.getOrUndefined(asked) ?? keys);
  }, Effect.tx);

  const openWoken: SessionRuns['openWoken'] = (open) =>
    nextWoken.pipe(
      Effect.flatMap((woken) =>
        open(woken).pipe(
          Effect.onExit((exit) =>
            finishWoken(woken, Exit.isSuccess(exit) && exit.value),
          ),
          Effect.forkScoped,
        ),
      ),
      Effect.forever,
    );

  // -------------------------------------------------------------- launches

  /** Take the id for `live`, unless a stop was here first or a file
   *  operation holds it. */
  const claim = Effect.fnUntraced(function* (live: Live) {
    const { runId, parent } = live;
    const closed = yield* closedRejection;
    if (closed) return yield* closed;
    const entry = yield* entryOf(runId);
    if (entry?.kind === 'operation') return 'busy';
    if (entry?.kind === 'stopped') {
      yield* setEntry(runId, undefined);
      return 'stopped';
    }
    if (entry) return yield* new RunLive({ runId });
    const owner = parent === undefined ? undefined : yield* liveOf(parent);
    if (owner && (yield* TxRef.get(owner.state)).stop !== null)
      return 'stopped';
    yield* setEntry(runId, live);
    return 'claimed';
  }, Effect.tx);

  /** Wait until no file operation holds `runId`. */
  const operationOver = (runId: RunId) =>
    Effect.tx(
      Effect.flatMap(entryOf(runId), (entry) =>
        entry?.kind === 'operation' ? Effect.txRetry : Effect.void,
      ),
    );

  /**
   * The run's fiber: the opening, interruptible, in the fiber's own scope;
   * then the answer to its launcher and the run, interruptible, whose
   * every exit reaches the run's end. A stop interrupts either: one that
   * cuts the opening, or meets one that failed, ends the run on the rows
   * the opening committed. An opening that did not succeed is this
   * program's value, for {@link leave} to report once its resources close.
   */
  const drive = <A, O, E>(
    live: Live,
    launch: Launch<A, O, E>,
    answer: Deferred.Deferred<A, O | LaunchRejection>,
  ) =>
    Effect.gen(function* () {
      const opened = yield* Effect.exit(Effect.interruptible(launch));
      if (Exit.isFailure(opened)) {
        // A stop already claimed leaves the end here. Every later one
        // finds this phase and commits the end itself.
        const stop = yield* TxRef.modify(
          live.state,
          (state): [LiveState['stop'], LiveState] => [
            state.stop,
            { ...state, phase: 'failed' },
          ],
        );
        if (stop !== null) yield* endUnopened(live.runId, stop);
        return opened;
      }
      const { controls, run, answer: value } = opened.value;
      // Its loop reads its own queue from here on. A later activation
      // cannot use the keys of a message sent during this opening.
      yield* Effect.tx(
        Effect.andThen(
          change(live, { phase: 'running', controls }),
          TxHashMap.remove(wakes, live.runId),
        ),
      );
      // A caller can issue a command as soon as the answer wakes it.
      yield* Deferred.succeed(answer, value);
      yield* run(change(live, { phase: 'ending', controls: undefined }));
      return Exit.void;
    }).pipe(Effect.scoped, (program) =>
      // The environment a launch reads is its session's workspace's.
      Effect.flatMap(SessionRoots, ({ workspace }) =>
        Effect.provide(program, workspaceEnvironmentLayer(workspace)),
      ),
    );

  /**
   * The end of a run whose opening a stop cut, or which failed with a stop
   * asked: its `run.stop` and CANCELLED end, if it has rows and no end. The
   * stop wrote its row first when the run had rows then, and stopped the
   * runs under it; an opening it cut may have committed rows after that
   * (its batch is uninterruptible), which end here with the stop's reason.
   * One the store refused is said: the run reads as interrupted at its
   * next open.
   */
  const endUnopened = Effect.fnUntraced(
    function* (runId: RunId, reason: RunStopReason) {
      if ((yield* TxRef.get(session)) === 'disposed') return;
      yield* stopRun(log, runId, reason, 'finishOpening');
    },
    (ending, runId) =>
      Effect.catchCause(
        ending,
        logFailure(
          CHANNEL,
          `Run ${runId}: the stop that cut its opening was not recorded`,
        ),
      ),
  );

  /** Why a launch was told no, from how its fiber left before the opening
   *  answered: the opening's own failure, or, cut by nothing but an
   *  interruption, the session's close or a stop. Any other failure is the
   *  run program's bug, and the launch dies of it. */
  const notOpened = <O>(
    runId: RunId,
    exit: Exit.Exit<Exit.Exit<unknown, O>, unknown>,
  ): Effect.Effect<Cause.Cause<O | LaunchRejection>> => {
    const opening =
      Exit.isSuccess(exit) && Exit.isFailure(exit.value)
        ? exit.value.cause
        : undefined;
    const cause = opening ?? (Exit.isFailure(exit) ? exit.cause : Cause.empty);
    if (Cause.hasInterruptsOnly(cause) || cause.reasons.length === 0)
      return Effect.map(closedRejection, (closed) =>
        Cause.fail(closed ?? new RunStopped({ runId })),
      );
    return Effect.succeed(
      opening ??
        Cause.fromReasons(
          cause.reasons.map((reason) =>
            Cause.isFailReason(reason)
              ? Cause.makeDieReason(reason.error)
              : reason,
          ),
        ),
    );
  };

  /** Give the id up. A stop still being recorded keeps a launch off until
   *  its rows are in. A run that opened wakes itself for what its loop left
   *  unread, its parent even after an awaited call, and the runs it
   *  reported to: none could be opened while it was here. */
  const giveUp = Effect.fnUntraced(function* (live: Live) {
    const { runId } = live;
    if ((yield* entryOf(runId)) !== live) return;
    const { phase, recording, reportedTo } = yield* TxRef.get(live.state);
    if (recording) return yield* Effect.txRetry;
    yield* setEntry(runId, undefined);
    if (phase === 'opening' || phase === 'failed') return;
    const parent = view.record(runId)?.start?.parent?.id;
    yield* Effect.forEach(
      new Set([
        runId,
        ...(parent === undefined ? [] : [parent]),
        ...reportedTo,
      ]),
      (id) => wake(id),
      { discard: true },
    );
  }, Effect.tx);

  /** A run's last step, whatever its exit. A launcher told the run did not
   *  open finds the id free. What an opened run failed with is logged: no
   *  one need be waiting for it. */
  const leave = Effect.fnUntraced(function* <A, O>(
    live: Live,
    answer: Deferred.Deferred<A, O | LaunchRejection>,
    drained: Deferred.Deferred<Error | undefined>,
    exit: Exit.Exit<Exit.Exit<unknown, O>, unknown>,
  ) {
    yield* giveUp(live);
    yield* publishHeld;
    const answered = yield* Deferred.isDone(answer);
    if (!answered)
      yield* Deferred.failCause(answer, yield* notOpened(live.runId, exit));
    // A failure beside a stop is still reported, though the run's outcome
    // reads the stop (`outcomeFromCause`).
    const left = Exit.isSuccess(exit) ? exit.value : exit;
    const failure =
      Exit.isFailure(left) && !Cause.hasInterruptsOnly(left.cause)
        ? ensureError(left.cause)
        : undefined;
    if (answered && failure)
      yield* logFailure(
        CHANNEL,
        `Run ${live.runId} failed as it ended`,
      )(failure);
    yield* Deferred.succeed(drained, failure);
  });

  const register: SessionRuns['register'] = <A, O, E>(
    runId: RunId,
    launch: Launch<A, O, E>,
    parent?: RunId,
  ) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const answer = yield* Deferred.make<A, O | LaunchRejection>();
        const drained = yield* Deferred.make<Error | undefined>();
        const state = yield* TxRef.make<LiveState>({
          phase: 'opening',
          controls: undefined,
          stop: null,
          recording: null,
          reportedTo: [],
        });
        const live: Live = {
          kind: 'live',
          runId,
          parent,
          state,
          fiber: yield* Deferred.make<Fiber.Fiber<unknown, unknown>>(),
          stopping: Effect.map(TxRef.get(state), ({ stop }) => stop !== null),
          controls: Effect.map(TxRef.get(state), ({ controls }) => controls),
          opened: Effect.map(
            Effect.exit(Deferred.await(answer)),
            Exit.isSuccess,
          ),
          drained: Deferred.await(drained),
        };
        let claimed = yield* claim(live);
        while (claimed === 'busy') {
          // Nothing is held yet, so even an awaiting call can still leave.
          yield* Effect.interruptible(operationOver(runId));
          claimed = yield* claim(live);
        }
        if (claimed === 'stopped') return yield* new RunStopped({ runId });
        yield* publishHeld;
        const keys = yield* LaunchKeys;
        const fiber = yield* Effect.flatMap(services, (context) =>
          drive(live, launch, answer).pipe(
            Effect.provideContext(context),
            Effect.provideService(LaunchKeys, keys),
          ),
        ).pipe(
          Effect.onExit((exit) => leave(live, answer, drained, exit)),
          // The run belongs to the session: nothing of its caller's context
          // but the keys reaches it.
          Effect.updateContext((_: Context.Context<never>) => process),
          // A stop before the first step must still reach the run's end.
          Effect.forkIn(fibers, {
            startImmediately: true,
            uninterruptible: true,
          }),
        );
        yield* Deferred.succeed(live.fiber, fiber);
        // A session disposed since the claim runs nothing of the fiber.
        if (fiber.pollUnsafe())
          yield* leave(live, answer, drained, Exit.succeed(Exit.void));
        return {
          answer: Deferred.await(answer),
          release: stopping({ runId, live }, 'released', true).pipe(
            Effect.catchCause(
              logFailure(CHANNEL, `Run ${runId}: its release was not recorded`),
            ),
            Effect.andThen(live.drained),
            Effect.asVoid,
          ),
        };
      }),
    );

  // ------------------------------------------------------------------ stop

  /** Signal the fiber and go on: nothing here waits for a run to unwind. */
  const interrupt = (live: Live) =>
    Effect.map(Deferred.await(live.fiber), (fiber) => fiber.interruptUnsafe());

  /** The open requests to resume any of `runIds` end. */
  const withdraw = Effect.fnUntraced(function* (runIds: readonly RunId[]) {
    for (const [request, id] of yield* TxHashMap.entries(requests))
      if (runIds.includes(id)) yield* TxHashMap.remove(requests, request);
  }, Effect.tx);

  /**
   * What a stop has to do, decided and marked `by` it in one step: the fiber
   * to interrupt, if one drives the run here, and what to `record` first, if
   * the session still records. With nothing left to do, whether a fiber here
   * has been stopped already. A user's stop also covers input accepted since
   * the previous one, so it waits for that one's rows.
   */
  const claimStop = Effect.fnUntraced(function* (
    { runId, live, createdAt }: StopTarget,
    reason: RunStopReason,
    cascade: boolean,
    by: symbol,
  ) {
    const entry = yield* entryOf(runId);
    if (live && entry !== live) return false;
    if (
      createdAt !== undefined &&
      (yield* log.facts(runId))?.start?.commit !== createdAt
    )
      return yield* changedBeforeStop;
    if ((yield* TxRef.get(session)) !== 'open') {
      const held = liveIn(entry);
      return held ? { live: held, record: undefined } : false;
    }
    if (entry?.kind === 'live') {
      const { phase, stop, recording } = yield* TxRef.get(entry.state);
      const again = stop !== null && reason !== 'user';
      if (recording && !again) return yield* Effect.txRetry;
      yield* withdraw([runId]);
      if (again) return true;
      yield* change(entry, {
        stop: stop ?? reason,
        recording: { by, prior: stop },
      });
      return {
        live: entry,
        record: phase === 'failed' ? ('end' as const) : ('interrupt' as const),
      };
    }
    if (entry?.kind === 'stop' ? reason === 'user' : !isFree(entry) && cascade)
      return yield* Effect.txRetry;
    yield* withdraw([runId]);
    if (entry || !cascade) return false;
    // A launch is refused until the end is in.
    yield* setEntry(runId, { kind: 'stop', by, after: undefined });
    return { live: undefined, record: 'end' as const };
  }, Effect.tx);

  /** The runs asked for here that no fiber drives yet, `runId` aside. */
  const askedElsewhere = Effect.fnUntraced(function* (runId: RunId) {
    const asked = new Set([
      ...(yield* TxHashMap.keys(wakes)),
      ...(yield* TxHashSet.toHashSet(waking)),
      ...(yield* TxHashMap.values(requests)),
    ]);
    const held = yield* TxRef.get(entries);
    return [...asked].filter((id) => id !== runId && !liveIn(held.get(id)));
  }, Effect.tx);

  /**
   * One stop of one run: {@link claimStop} decides it, this carries it out
   * and lets go of the run on every exit. `cascade` is whether it reaches
   * the runs under it and ends a run no fiber here drives; a stop under an
   * ancestor's cascade does neither, the ancestor's covering the whole tree.
   * Answers whether a fiber here took the stop.
   */
  const stopping = (
    target: StopTarget,
    reason: RunStopReason,
    cascade: boolean,
  ): Effect.Effect<boolean, StopError> =>
    Effect.suspend(() => {
      const { runId, createdAt } = target;
      const by = Symbol(runId);
      const under = cascade ? stopUnder(runId, reason) : Effect.void;
      /** Commit the stop. Answers whether the run had rows to record it on. */
      const record = Effect.fnUntraced(function* (action: 'interrupt' | 'end') {
        const children = yield* stopRun(
          log,
          runId,
          reason,
          action,
          createdAt,
          cascade && reason === 'user' ? yield* askedElsewhere(runId) : [],
        );
        if (children) yield* withdraw(children);
        return children !== null;
      });
      return Effect.gen(function* () {
        const claimed = yield* claimStop(target, reason, cascade, by);
        if (typeof claimed === 'boolean') return claimed;
        const { live, record: action } = claimed;
        if (action === undefined) yield* interrupt(live);
        // Its `run.stop` row, then the runs under it, then its fiber's
        // interruption. A stop the store refused still stops the work:
        // the fibers it reaches here are interrupted with no stop row, each
        // commits its cancelled end if the store takes one by then, and
        // the failure goes to the caller.
        else if (live)
          yield* record(action).pipe(
            Effect.andThen(under),
            Effect.onError(() =>
              cascade ? interruptUnder(runId) : Effect.void,
            ),
            Effect.ensuring(interrupt(live)),
          );
        // No fiber here drives it: its end commits with its stop.
        else if (yield* record(action)) yield* under;
        else if (createdAt !== undefined) return yield* changedBeforeStop;
        // No rows: the launch has not registered yet, and is refused when it
        // does.
        else
          yield* setEntry(runId, {
            kind: 'stop',
            by,
            after: { kind: 'stopped' },
          });
        return live !== undefined;
      }).pipe(Effect.onExit((exit) => letGo(runId, by, Exit.isFailure(exit))));
    });

  /** A stop of `runId` stops every run held here under it, at any depth,
   *  each with no cascade of its own (this one covers the whole tree). One
   *  can start another while the stops before its own commit, so ask again
   *  until none is new. */
  const stopUnder = Effect.fnUntraced(function* (
    runId: RunId,
    reason: RunStopReason,
  ) {
    const reached = new Set<Live>();
    for (;;) {
      const held = (yield* heldUnder(runId)).filter(
        (live) => !reached.has(live),
      );
      if (held.length === 0) return;
      for (const live of held) {
        reached.add(live);
        yield* stopping({ runId: live.runId, live }, reason, false);
      }
    }
  });

  /** Interrupt every fiber held here under `runId`, writing nothing: a
   *  stop whose row the store refused. */
  const interruptUnder = (runId: RunId) =>
    Effect.flatMap(heldUnder(runId), (held) =>
      Effect.forEach(held, interrupt, { discard: true }),
    );

  // ------------------------------------------------------------- inactive

  const withInactiveRun: SessionRuns['withInactiveRun'] = (runId, operation) =>
    Effect.suspend(() => {
      const by = Symbol(runId);
      const hold = Effect.gen(function* () {
        const entry = yield* entryOf(runId);
        if (entry?.kind === 'live' || (yield* heldUnder(runId)).length > 0)
          return yield* new RunLive({ runId });
        if (entry && entry.kind !== 'stopped') return yield* Effect.txRetry;
        // A stop asked of the id before it had rows stands again after.
        yield* setEntry(runId, { kind: 'operation', by, after: entry });
      }).pipe(Effect.tx);
      return Effect.andThen(hold, operation).pipe(
        Effect.ensuring(letGo(runId, by)),
      );
    });

  const remove: SessionRuns['remove'] = Effect.fnUntraced(function* (run) {
    if (!run.actions.includes('delete'))
      return yield* new Rejected({ reason: runActionRejection(run, 'delete') });
    const { runIds } = yield* removeRun(run.id, run.createdAt, (step) =>
      withInactiveRun(run.id, step),
    ).pipe(
      Effect.mapError((error): RequestError => {
        if (error instanceof RunLive) return new RunActive({ runId: run.id });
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
    yield* withdraw(runIds);
    yield* TxHashMap.remove(names, run.id);
    return runIds;
  });

  // The fibers end with their scope, right after this: a run leaving
  // then wakes nothing and tells the view nothing.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* TxRef.set(session, 'disposed');
      yield* TxRef.set(entries, new Map());
      yield* publishHeld;
    }),
  );

  return {
    retrying,
    heldIds,
    get: (runId) => liveIn(entries.value.get(runId)),
    closing: Effect.map(TxRef.get(session), (state) => state !== 'open'),
    start: (runId, launch, parent) =>
      Effect.flatMap(register(runId, launch, parent), ({ answer }) => answer),
    register,
    stop: (run, reason) =>
      stopping(
        typeof run === 'string'
          ? { runId: run }
          : { runId: run.id, createdAt: run.createdAt },
        reason,
        true,
      ),
    interrupt: Effect.fnUntraced(function* (runId) {
      const live = yield* liveOf(runId);
      if (live) yield* interrupt(live);
      return live !== undefined;
    }),
    remove,
    withInactiveRun,
    resumeRequest: Effect.fnUntraced(function* (id) {
      const request = Symbol(id);
      const asked = Effect.gen(function* () {
        yield* TxHashMap.set(requests, request, id);
        return { through: log.now(), holder: yield* liveOf(id) };
      }).pipe(Effect.tx);
      return {
        ...(yield* Effect.acquireRelease(asked, () =>
          TxHashMap.remove(requests, request),
        )),
        stopped: Effect.tx(
          Effect.flatMap(TxHashMap.has(requests, request), (waiting) =>
            waiting ? Effect.txRetry : Effect.void,
          ),
        ),
      };
    }),
    wake,
    reported: Effect.fnUntraced(function* (sender, recipients) {
      const live = yield* liveOf(sender);
      if (live) yield* change(live, { reportedTo: recipients });
      else yield* Effect.forEach(recipients, (id) => wake(id));
    }, Effect.tx),
    openWoken,
    takeName: Effect.fnUntraced(function* (root, nameAt, listed) {
      const taken = Option.getOrElse(
        yield* TxHashMap.get(names, root),
        () => new Set(listed()),
      );
      let index = 0;
      while (taken.has(nameAt(index))) index += 1;
      const name = nameAt(index);
      yield* TxHashMap.set(names, root, new Set([...taken, name]));
      return name;
    }, Effect.tx),
    interruptAll: Effect.gen(function* () {
      const live = yield* Effect.tx(
        Effect.gen(function* () {
          if ((yield* TxRef.get(session)) === 'open')
            yield* TxRef.set(session, 'closing');
          return yield* allLive;
        }),
      );
      yield* Effect.forEach(live, interrupt, { discard: true });
    }),
    awaitDrained: (runId) =>
      Effect.tx(
        Effect.flatMap(allLive, (held) =>
          held.some((live) => runId === undefined || live.runId === runId)
            ? Effect.txRetry
            : Effect.void,
        ),
      ),
  };
});

const changedBeforeStop = Effect.fail(
  new Unavailable({
    reason: 'The selected task changed before it could be stopped.',
  }),
);

/**
 * A session's run registry: the launch door, the stops and the steps on an
 * inactive run, a loop's controls. Built by the session layer, for the
 * session's scope (`sessionOwners.ts`); the session's runs, its requests and
 * the SDK's reads of it take it from context. It never leaves the harness. A
 * host holds a `LocalSession`.
 */
export class RunRegistry extends Context.Service<RunRegistry, SessionRuns>()(
  '@texra-ai/worldline/session/RunRegistry',
) {
  static readonly make = makeRuns;
}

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
