/**
 * A host request and a wake for queued input both resume a run here.
 * The session supplies the launch keys. The registry owns the run's
 * fiber and the join of concurrent callers.
 */
import { Effect, Schema } from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import { continuationOf } from '@agent/storage/continuation';
import { getRunRecords, readAgentConfig } from '@agent/storage/runOwnership';
import { logFailure } from '@logger/effectLog';
import {
  type CommitOrdinal,
  type ResumeRefusal,
  ResumeRefusalSchema,
  type RunId,
} from '@shared/schemas';
import { unusableRows, SessionLog } from '@shared/session/runHistory';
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

/**
 * Open from the stored rows on the session's own fiber. A concurrent
 * caller joins the same activation. A stop that cuts the opening or a
 * launch that cannot be joined refuses the resume.
 */
export const resumeRun = (
  runId: RunId,
  options: ResumeRunOptions,
): Effect.Effect<
  ResumeHandOff,
  AgentOpeningError | LogWriteError | RunAdmissionClosed,
  RunRegistry
> =>
  Effect.flatMap(RunRegistry, (runs) =>
    runs.startOrJoin(runId, openResume(runId, options)).pipe(
      Effect.map((activation): ResumeHandOff => ({ activation })),
      Effect.catchTag('ResumeNotOpened', ({ failed }) =>
        Effect.succeed<ResumeHandOff>({ failed }),
      ),
      Effect.catchTag(['RunStopped', 'RunLive'], () =>
        Effect.succeed<ResumeHandOff>(REFUSED),
      ),
      Effect.catch((error) => refusalFor(error, runId)),
    ),
  );

/** Read the stored launch once, after the registry holds the id. A
 *  concurrent resume joins that opening even while storage is loading. */
const openResume = Effect.fn('resumeRun.open')(function* (
  runId: RunId,
  options: ResumeRunOptions,
) {
  const refuse = ({ failed }: ResumeRefused) =>
    Effect.fail(new ResumeNotOpened({ failed }));
  const facts = yield* (yield* SessionLog).facts(runId);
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
    const input = yield* (yield* Inbox).read(runId);
    if (!input.followUps.length) return yield* refuse(REFUSED);
    return yield* externalAgentRun(runId, {
      kind: 'resume',
      agent: stored.identity.tool,
      config,
      previous: yield* getRunRecords(runId).readReport(),
    });
  }
  // Its parent, less one the store no longer lists: the run's edge for
  // this activation, taken from its rows, never from its caller.
  const edge = stored.parent?.id;
  const start =
    edge === undefined || (yield* getRunRecords(edge).exists())
      ? stored
      : { ...stored, parent: null };
  return yield* executeAgent(runId, config, {
    ...options,
    entry: { kind: 'resume', start },
  });
});
