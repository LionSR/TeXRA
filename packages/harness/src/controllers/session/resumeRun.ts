/**
 * Session policy for resuming a stored run. A host wants a handle and
 * joins an existing activation. Queued input needs only one reader.
 */
// Third-party imports
import { Cause, Clock, Effect, Schema, type Scope } from 'effect';

// Local imports
import { needsWake } from '@agent/followUp/FollowUpReader';
import { continuationOf } from '@agent/storage/continuation';
import { readAgentConfig, readRunDelivery } from '@agent/storage/runOwnership';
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
  RunRegistry,
  type Woken,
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
  return yield* Effect.raceFirst(
    Effect.as(stopped, REFUSED),
    Effect.gen(function* () {
      const opening = openResume(runId, options, through);
      for (;;) {
        const result = yield* activate(runs, runId, opening).pipe(
          Effect.catchTag('RunStopped', () => Effect.succeed(REFUSED)),
          Effect.catchTag('RunLive', () => Effect.succeed(null)),
        );
        if (result !== null) return result;
        const live = runs.get(runId);
        if (!live) return REFUSED;
        if (yield* live.stopping) {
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
          (live !== initial && record.start.commit > through)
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

/** The messages queued on `id`, or null when none starts its reader. */
const waitingOn = Effect.fnUntraced(function* (id: RunId) {
  const input = yield* (yield* SessionLog).inbox(id);
  const now = yield* Clock.currentTimeMillis;
  return needsWake(input, now) ? input.followUps : null;
});

/**
 * Resume each run its queued input asks for, for the session's lifetime. The
 * newest user message supplies its own credentials while it is queued, even
 * when it supplies none. A report never changes the client.
 */
export const resumeForInput = Effect.gen(function* () {
  const runs = yield* RunRegistry;
  const log = yield* SessionLog;
  const resume = Effect.fn('resumeForInput')(
    function* ({ id, keys, superseded }: Woken) {
      // The following read includes every send that completed while waiting.
      const through = log.now();
      const waiting = yield* waitingOn(id);
      if (waiting === null) return false;
      const apiKeys =
        keys && waiting.some(({ followUpId }) => followUpId === keys.followUpId)
          ? keys.values
          : {};
      const opening = Effect.gen(function* () {
        // A new client, a stop or another activation can intervene before
        // the registry grants the id. Never launch for a newer client's input.
        if (
          (yield* superseded) ||
          (log.now() !== through && (yield* waitingOn(id)) === null)
        )
          return yield* Effect.interrupt;
        return yield* openResume(id, {}, through);
      });
      const answer = yield* activate(runs, id, opening).pipe(
        Effect.provideService(LaunchKeys, apiKeys),
        // A host claimed the id after the check. Wait for its answer.
        Effect.catchTag('RunLive', () => Effect.succeed('taken' as const)),
        Effect.catchTag(
          ['RunStopped', 'RunAdmissionClosed'],
          () => Effect.void,
        ),
      );
      if (answer === 'taken') return true;
      if (answer && 'failed' in answer)
        yield* Effect.logWarning(
          `Run ${id} was not resumed for its input: ${describeRejection(answer.failed)}`,
        ).pipe(withLogChannel(CHANNEL));
      return false;
    },
    (resumed, { id }) =>
      Effect.catchCause(resumed, (cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.succeed(false)
          : logFailure(
              CHANNEL,
              `Run ${id} was not resumed. Its messages remain queued.`,
            )(cause).pipe(Effect.as(false)),
      ),
  );
  return yield* runs.openWoken(resume);
});

/** Read the stored launch once, after the registry holds the id, of the run
 *  that existed `through` when the resume was asked for. A concurrent resume
 *  joins that opening even while storage is loading. */
const openResume = Effect.fn('resumeRun.open')(function* (
  runId: RunId,
  options: ResumeRunOptions,
  through: CommitOrdinal,
) {
  const refuse = ({ failed }: ResumeRefused) =>
    Effect.fail(new ResumeNotOpened({ failed }));
  const view = yield* SessionViewAccess;
  yield* view.latest;
  const facts = view.record(runId) ?? null;
  // The id may have been reused after delivery, while this wake waited.
  if (facts?.start && facts.start.commit > through)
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
      previous: yield* readRunDelivery(facts),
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
