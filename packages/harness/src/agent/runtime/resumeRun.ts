/**
 * Session policy for resuming a stored run. A host wants a handle and
 * joins an existing activation. Queued input needs only one reader.
 */
// Third-party imports
import { Cause, Effect, Exit, Schema } from 'effect';

// Local imports
import { Inbox } from '@agent/followUp/Inbox';
import { continuationOf } from '@agent/storage/continuation';
import { readAgentConfig, readRunReport } from '@agent/storage/runOwnership';
import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  type CommitOrdinal,
  describeRefusal,
  type ResumeRefusal,
  ResumeRefusalSchema,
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
} from './executeAgent';
import { externalAgentRun } from './processRun';
import type { LogWriteError } from '@shared/session/sessionLog';
import { type RunAdmissionClosed, RunRegistry } from './runRegistry';

/** What a resume answers: the commit of the activation it opened, which
 *  the caller now holds, or the refusal its records decided. */
type ResumeHandOff = { readonly activation: CommitOrdinal } | ResumeRefused;

/** A resume's answer short of an activation: the refusal its records
 *  decided. */
type ResumeRefused = { readonly failed: ResumeRefusal };

/** A resume's refusal of a run that cannot continue here. */
const REFUSED: ResumeRefused = Object.freeze({
  failed: Object.freeze({ kind: 'notResumable' }),
});

/** A host may supply tools and choose whether the root waits for input. */
type ResumeRunOptions = Pick<ExecuteAgentOptions, 'tools' | 'stopAfterCycle'>;

const CHANNEL = 'ResumeRun';

/** A resume that did not open: told as the opening's failure, so the
 *  run's fiber ends with nothing opened, and answered as the refusal it
 *  carries. */
class ResumeNotOpened extends Schema.TaggedError<ResumeNotOpened>()(
  'ResumeNotOpened',
  { failed: ResumeRefusalSchema },
) {}

/**
 * Rows that this build cannot use prevent a resume. Other failures, such
 * as a disk error, propagate to the caller.
 */
function refusalFor<E extends Error>(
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
    Effect.catch((error) => refusalFor(error, runId)),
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
  RunRegistry | SessionViewAccess
> {
  const runs = yield* RunRegistry;
  const view = yield* SessionViewAccess;
  const opening = openResume(runId, options);
  for (;;) {
    const result = yield* activate(runs, runId, opening).pipe(
      Effect.catchTag('RunStopped', () => Effect.succeed(REFUSED)),
      Effect.catchTag('RunLive', () => Effect.succeed(null)),
    );
    if (result !== null) return result;
    const live = runs.get(runId);
    if (!live || !(yield* live.opened)) return REFUSED;
    yield* view.latest;
    const current = runs.get(runId);
    if (!current) return REFUSED;
    if (current !== live) continue;
    const record = view.record(runId);
    if (!record?.activation) return REFUSED;
    if (record.end === null) return { activation: record.activation.commit };
    yield* live.drained;
  }
});

/** Wait only for a competing opening or stop. A successful opening reads
 *  its own input and rechecks on exit. A failed launch leaves input queued. */
export const resumeForInput = Effect.fn('resumeForInput')(function* (
  runId: RunId,
  keyOwner: CommitOrdinal | undefined,
) {
  const runs = yield* RunRegistry;
  if (runs.closing || (yield* runs.opens(runId))) return;
  const inbox = yield* Inbox;
  const log = yield* SessionLog;
  const through = log.now();
  if (!(yield* inbox.owesResume(runId))) return;
  const opening = Effect.gen(function* () {
    // A stop or another activation can intervene while this wake waits
    // for the id. Recheck under the hold only if a commit intervened.
    if (log.now() !== through && !(yield* inbox.owesResume(runId)))
      return yield* Effect.interrupt;
    return yield* openResume(runId, {}, keyOwner);
  });
  const resumed = yield* Effect.exit(
    activate(runs, runId, opening).pipe(
      Effect.retry({
        while: (error) =>
          error._tag === 'RunLive' &&
          Effect.map(runs.opens(runId), (opened) => !opened),
      }),
      Effect.catchTag(
        ['RunLive', 'RunStopped', 'RunAdmissionClosed'],
        () => Effect.void,
      ),
    ),
  );
  if (Exit.isFailure(resumed)) {
    if (!Cause.hasInterruptsOnly(resumed.cause))
      yield* Effect.logError(`Failed to resume run ${runId}`).pipe(
        Effect.annotateLogs({ data: resumed.cause }),
        withLogChannel(CHANNEL),
      );
    return;
  }
  const answer = resumed.value;
  if (answer && 'failed' in answer)
    yield* Effect.logWarning(
      `Run ${runId} was not resumed for its input: ${describeRefusal(answer.failed)}`,
    ).pipe(withLogChannel(CHANNEL));
});

/** Read the stored launch once, after the registry holds the id. A
 *  concurrent resume joins that opening even while storage is loading. */
const openResume = Effect.fn('resumeRun.open')(function* (
  runId: RunId,
  options: ResumeRunOptions,
  keyOwner?: CommitOrdinal,
) {
  const refuse = ({ failed }: ResumeRefused) =>
    Effect.fail(new ResumeNotOpened({ failed }));
  const view = yield* SessionViewAccess;
  yield* view.latest;
  const facts = view.record(runId) ?? null;
  // The id may have been reused after delivery, while this wake waited.
  if (keyOwner !== undefined && facts?.start?.commit !== keyOwner)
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
