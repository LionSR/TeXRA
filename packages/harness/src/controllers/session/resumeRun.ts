/**
 * Session policy for resuming a stored run. A host wants a handle and
 * joins an existing activation. Queued input needs only one reader.
 */
// Third-party imports
import { Cause, Clock, Effect, Schema, type Scope } from 'effect';

// Local imports
import {
  type Inbox,
  type MessageKeys,
  runMessages,
} from '@agent/followUp/Inbox';
import type { LiveRun } from '@agent/runtime/runs';
import { needsWake } from '@agent/followUp/FollowUpReader';
import { continuationOf } from '@agent/storage/continuation';
import { readAgentConfig, readRunReport } from '@agent/storage/runOwnership';
import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  type CommitOrdinal,
  describeRejection,
  type ResumeRejection,
  ResumeRejectionSchema,
  type RunId,
} from '@shared/schemas';
import {
  unusableRows,
  SessionViewAccess,
  SessionLog,
} from '@shared/session/runHistory';
import { toErrorMessage } from '@utils/errors/errorMessage';

import {
  type AgentOpeningError,
  executeAgent,
  type ExecuteAgentOptions,
} from '@agent/runtime/executeAgent';
import { externalAgentRun } from '@agent/runtime/processRun';
import type { LogWriteError } from '@shared/session/sessionLog';
import {
  LaunchKeys,
  type RunAdmissionClosed,
  type RunSchedule,
  RunRegistry,
} from '@agent/runtime/runRegistry';

/** What a resume answers: the commit of the activation it opened, which
 *  the caller now holds, or the rejection its records decided. */
type ResumeHandOff = { readonly activation: CommitOrdinal } | ResumeRefused;

/** A resume's answer short of an activation: the rejection its records
 *  decided. */
type ResumeRefused = { readonly failed: ResumeRejection };

/** A resume's rejection of a run that cannot continue here. */
const REFUSED: ResumeRefused = Object.freeze({
  failed: Object.freeze({ kind: 'notResumable' }),
});

/** A host may supply tools and choose whether the root waits for input. */
type ResumeRunOptions = Pick<ExecuteAgentOptions, 'tools' | 'stopAfterCycle'>;

const CHANNEL = 'ResumeRun';

/** A resume that did not open: told as the opening's failure, so the
 *  run's fiber ends with nothing opened, and answered as the rejection it
 *  carries. */
class ResumeNotOpened extends Schema.TaggedError<ResumeNotOpened>()(
  'ResumeNotOpened',
  { failed: ResumeRejectionSchema },
) {}

/**
 * Rows that this build cannot use prevent a resume. Other failures, such
 * as a disk error, propagate to the caller.
 */
function rejectionFor<E extends Error>(
  error: E,
  runId: RunId,
): Effect.Effect<ResumeRefused, E> {
  if (!unusableRows(error)) return Effect.fail(error);
  return logFailure(
    CHANNEL,
    `Refusing to resume ${runId}: its saved state cannot be used: ${toErrorMessage(error)}`,
  )(error).pipe(Effect.as({ failed: { kind: 'unusableCheckpoint' } } as const));
}

/** Only one caller can open an activation under this id. */
const activate = (
  runs: RunRegistry['Service'],
  runId: RunId,
  opening: ReturnType<typeof openResume>,
) =>
  runs.start(runId, opening).pipe(
    Effect.map((activation): ResumeHandOff => ({ activation })),
    Effect.catchTag('ResumeNotOpened', ({ failed }) =>
      Effect.succeed<ResumeHandOff>({ failed }),
    ),
    Effect.catch((error) => rejectionFor(error, runId)),
  );

/** Join a concurrent opening only while its activation remains current.
 *  If its end committed before the fiber left, wait for that fiber before
 *  trying to open a new activation. */
export const resumeRun = Effect.fn('resumeRun')(function* (
  runId: RunId,
  options: ResumeRunOptions,
): Effect.fn.Return<
  ResumeHandOff,
  AgentOpeningError | LogWriteError | RunAdmissionClosed,
  RunRegistry | SessionViewAccess | Scope.Scope
> {
  const runs = yield* RunRegistry;
  const view = yield* SessionViewAccess;
  const {
    through,
    stopped,
    holder: initial,
  } = yield* runs.resumeRequest(runId);
  const current = (start: CommitOrdinal) => start <= through;
  return yield* Effect.raceFirst(
    Effect.as(stopped, REFUSED),
    Effect.gen(function* () {
      const opening = openResume(runId, options, current);
      for (;;) {
        const result = yield* activate(runs, runId, opening).pipe(
          Effect.catchTag('RunStopped', () => Effect.succeed(REFUSED)),
          Effect.catchTag('RunLive', () => Effect.succeed(null)),
        );
        if (result !== null) return result;
        const live = runs.get(runId);
        if (!live) return REFUSED;
        if (live.stopping) {
          yield* live.drained;
          continue;
        }
        if (!(yield* live.opened)) return REFUSED;
        yield* view.latest;
        const record = view.record(runId);
        // A fresh launch can already hold the id before its first commit.
        // A later holder must prove it belongs to the original run.
        if (
          !record?.start ||
          (live !== initial && !current(record.start.commit))
        )
          return REFUSED;
        const holder = runs.get(runId);
        if (!holder) return REFUSED;
        if (holder !== live) continue;
        if (!record.activation) return REFUSED;
        if (record.end === null)
          return { activation: record.activation.commit };
        yield* live.drained;
      }
    }),
  );
}, Effect.scoped);

/**
 * One automatic opening per idle id. The session owns it from the commit
 * that requested it, including time spent waiting for a file operation.
 * A new user message supplies its own credentials, even when it supplies
 * none. A report never changes the client.
 */
export function inputResumes(
  log: SessionLog['Service'],
  view: SessionViewAccess['Service'],
  registry: () => RunRegistry['Service'],
  fork: (work: Effect.Effect<void>) => void,
): RunSchedule & { readonly inbox: Inbox['Service'] } {
  interface Wake {
    keys?: MessageKeys;
    again: boolean;
  }
  const scheduled = new Map<RunId, Wake>();
  const needed = (id: RunId) =>
    Effect.flatMap(log.inbox(id), (input) =>
      Effect.map(Clock.currentTimeMillis, (now) => needsWake(input, now)),
    );

  const resumeForInput = Effect.fn('resumeForInput')(function* (
    id: RunId,
    wake: Wake,
  ) {
    const runs = registry();
    if (runs.closing || (yield* runs.opens(id))) return;
    // The following read includes every send that completed while waiting.
    const { keys } = wake;
    wake.again = false;
    wake.keys = undefined;
    const through = log.now();
    if (!(yield* needed(id))) return;
    const opening = Effect.gen(function* () {
      // A new client, a stop or another activation can intervene before
      // the registry grants the id. Never launch for a newer client's input.
      if (wake.keys || (log.now() !== through && !(yield* needed(id))))
        return yield* Effect.interrupt;
      return yield* openResume(id, {}, (start) =>
        keys ? keys.createdAt === start : start <= through,
      );
    });
    const answer = yield* activate(runs, id, opening).pipe(
      Effect.provideService(LaunchKeys, keys?.values ?? {}),
      Effect.catchTag('RunLive', () =>
        Effect.sync(() => {
          // A host claimed the id after the check. Wait for its answer.
          wake.again = true;
          wake.keys ??= keys;
        }),
      ),
      Effect.catchTag(['RunStopped', 'RunAdmissionClosed'], () => Effect.void),
    );
    if (answer && 'failed' in answer)
      yield* Effect.logWarning(
        `Run ${id} was not resumed for its input: ${describeRejection(answer.failed)}`,
      ).pipe(withLogChannel(CHANNEL));
  });

  const request = (id: RunId, keys?: MessageKeys) => {
    const waiting = scheduled.get(id);
    if (waiting) {
      waiting.again = true;
      if (keys) waiting.keys = keys;
      return;
    }
    const wake: Wake = { keys, again: false };
    scheduled.set(id, wake);
    fork(
      resumeForInput(id, wake).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : logFailure(
                CHANNEL,
                `Run ${id} was not resumed. Its messages remain queued.`,
              )(cause),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            scheduled.delete(id);
            if (wake.again) request(id, wake.keys);
          }),
        ),
      ),
    );
  };

  // An opening may fail before it reads any input. A loop that has exited
  // cannot read it either. Hand off once on release of this precise fiber.
  const pending = new WeakMap<
    LiveRun,
    { keys?: MessageKeys; recipients?: readonly RunId[] }
  >();
  const held = (id: RunId) => registry().get(id);
  const wake = (id: RunId, keys?: MessageKeys) => {
    const live = held(id);
    if (!live) return request(id, keys);
    if (live.phase === 'running' && !live.stopping) return;
    const prior = pending.get(live);
    pending.set(live, { ...prior, keys: keys ?? prior?.keys });
  };

  return {
    inbox: {
      ...runMessages(log, held, wake),
      delivered(id, recipients) {
        // A report waits for its sender to release its id. A recovered child
        // has no sender left here, so its recipients can run immediately.
        const sender = id === undefined ? undefined : held(id);
        if (sender) pending.set(sender, { ...pending.get(sender), recipients });
        else for (const recipient of recipients) wake(recipient);
      },
    },
    waiting: () => scheduled.keys(),
    // An opened loop reads its own queue. A later activation cannot reuse
    // credentials sent during this opening.
    opened: (run) => pending.delete(run),
    released(id, sender) {
      const after = pending.get(sender);
      pending.delete(sender);
      if (sender.phase === 'opening') {
        if (after) wake(id, after.keys);
        return;
      }
      // Check the sender, its parent even for an awaited call, and every
      // other recipient once the sender can no longer read its queue.
      const parent = view.record(id)?.start?.parent?.id;
      wake(id, after?.keys);
      if (parent !== undefined) wake(parent);
      for (const recipient of after?.recipients ?? [])
        if (recipient !== parent && recipient !== id) wake(recipient);
    },
  };
}

/** Read the stored launch once, after the registry holds the id. A
 *  concurrent resume joins that opening even while storage is loading. */
const openResume = Effect.fn('resumeRun.open')(function* (
  runId: RunId,
  options: ResumeRunOptions,
  current: (start: CommitOrdinal) => boolean,
) {
  const refuse = ({ failed }: ResumeRefused) =>
    Effect.fail(new ResumeNotOpened({ failed }));
  const view = yield* SessionViewAccess;
  yield* view.latest;
  const facts = view.record(runId) ?? null;
  // The id may have been reused after delivery, while this wake waited.
  if (facts?.start && !current(facts.start.commit))
    return yield* Effect.interrupt;
  if (facts?.inputClosed) return yield* refuse(REFUSED);
  const continuation = continuationOf(facts);
  if (continuation.failed) return yield* refuse(continuation);
  const config = yield* readAgentConfig(facts);
  if (!config)
    return yield* refuse({ failed: { kind: 'missing', record: 'run' } });
  const { start: stored } = continuation;
  // An external agent continues its previous thread with the queued messages.
  if (
    stored.identity.kind === 'agent' &&
    stored.takesFollowUps &&
    stored.identity.tool !== undefined
  ) {
    if (!view.run(runId)?.queuedFollowUps.length) return yield* refuse(REFUSED);
    return yield* externalAgentRun(runId, {
      kind: 'resume',
      agent: stored.identity.tool,
      config,
      previous: yield* readRunReport(facts),
    });
  }
  // Its parent, less one the store no longer lists: the run's edge for
  // this activation, taken from its rows, never from its caller.
  const edge = stored.parent?.id;
  const start =
    edge === undefined || view.record(edge)?.start
      ? stored
      : { ...stored, parent: null };
  return yield* executeAgent(runId, config, {
    ...options,
    entry: { kind: 'resume', start },
  });
});
