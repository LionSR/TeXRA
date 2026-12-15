/**
 * The one resume path: a start from rows. A host continues a persisted run
 * through {@link resumeRun}, a wake (`wakeRun`) does the same with no
 * caller. The run is forked under its id (`RunRegistry.start`), and its
 * fiber decides the refusal from the run's records and opens it, which
 * answers the commit of its activation. A run a fiber here already drives
 * is answered as it runs.
 */
import { Effect, Option, Result, Schema } from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import { continuationOf } from '@agent/storage/continuation';
import { agentConfigOf, getRunRecords } from '@agent/storage/runOwnership';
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
  type AgentLaunch,
  type AgentOpeningError,
  executeAgent,
  type ExecuteAgentOptions,
} from './executeAgent'; // oxlint-disable-line import/no-cycle
import { prepareAgentDefinition } from './AgentLaunchContext';
import { type ExternalEntry, externalAgentRun } from './processRun';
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

/** What a resume's caller supplies: the run's extra tools, its progress
 *  callback, and whether a root stops after one cycle. It resumes in the
 *  caller's session, with the caller's `LaunchKeys`. */
export type ResumeRunOptions = Pick<
  ExecuteAgentOptions,
  'tools' | 'onProgress' | 'stopAfterCycle'
>;

const CHANNEL = 'ResumeRun';

/** A resume that did not open: told as the opening's failure, so the
 *  run's fiber ends with nothing opened, and answered as the refusal it
 *  carries. */
class ResumeNotOpened extends Schema.TaggedError<ResumeNotOpened>()(
  'ResumeNotOpened',
  { failed: ResumeRefusalSchema },
) {}

/**
 * The one reading of a resume's failure, at each step that can fail (its
 * record read, its launch): stored rows this build cannot use refuse the
 * resume; any other failure, the disk's, fails it. A launch already here
 * is {@link joinOpening}'s, and one a stop cut is refused.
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
 * Resume `runId`: on the run's own fiber, decide its refusal from its
 * records (gone, closed, nothing to continue from, an agent or plugin this
 * process cannot run), then open
 * it, a conversation under its stored configuration and a child under its
 * parent's edge. Answers once the activation committed. The whole of it is
 * the registry's launch (`RunRegistry.start`), on the session's context
 * whichever fiber asks (a host's, a wake's, a tool's): a run a fiber here
 * drives or opens is answered as it runs ({@link joinOpening}), one whose
 * end is stored is resumed once that fiber has left, and a stop that cuts
 * the decision or the opening refuses the resume.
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
    Effect.gen(function* () {
      // Which program runs it is its `run.start`'s, which never changes:
      // an external agent's conversation, or the loop's run. A run whose
      // facts cannot be read takes the loop's opening, which says why.
      const facts = yield* runs.inSession(
        Effect.option(SessionLog.use((log) => log.facts(runId))),
      );
      // A process child has the same identity and takes no messages: it
      // is never resumed.
      const start = Option.getOrNull(facts)?.start;
      const agent =
        start?.identity.kind === 'agent' && start.takesFollowUps
          ? start.identity.tool
          : undefined;
      const opening = openResume(runId);
      const opened =
        agent === undefined
          ? yield* runs.start(
              runId,
              executeAgent(
                runId,
                Effect.flatMap(opening, ({ config, start }) =>
                  Effect.map(
                    prepareAgentDefinition(config),
                    (definition): AgentLaunch => ({
                      definition,
                      options: {
                        stopAfterCycle: options.stopAfterCycle,
                        tools: options.tools,
                        onProgress: options.onProgress,
                        entry: { kind: 'resume', start },
                      },
                    }),
                  ),
                ),
              ),
            )
          : yield* runs.start(
              runId,
              externalAgentRun(
                runId,
                Effect.flatMap(opening, (resumed) =>
                  externalEntry(runId, agent, resumed),
                ),
              ),
            );
      return { activation: opened.activation } satisfies ResumeHandOff;
    }).pipe(
      Effect.catchTag('ResumeNotOpened', ({ failed }) =>
        Effect.succeed<ResumeHandOff>({ failed }),
      ),
      Effect.catchTag('RunStopped', () =>
        Effect.succeed<ResumeHandOff>(REFUSED),
      ),
      Effect.catch((error) => refusalFor(error, runId)),
      // `refusalFor` passes a launch already here through unchanged.
      Effect.catchTag('RunLive', () =>
        Effect.flatMap(joinOpening(runs, runId), (joined) =>
          joined === null ? resumeRun(runId, options) : Effect.succeed(joined),
        ),
      ),
    ),
  );

/**
 * A resume of a run a fiber here drives: one still opening (a wake's resume
 * of the same input, a host's second resume) is joined, then the run is
 * answered as it runs here, by the activation it runs. One whose opening
 * failed is not resumable. One whose activation's end is
 * already stored, its fiber still leaving, runs here no more: once that
 * fiber has left this answers `null`, and the resume starts over.
 */
const joinOpening = (
  runs: RunRegistry['Service'],
  runId: RunId,
): Effect.Effect<ResumeHandOff | null> =>
  Effect.suspend(() =>
    // Once the opening has answered, whichever way: one that failed left no
    // run here, which reads below as not resumable, and its launch reports
    // the failure.
    (runs.opened(runId) ?? Effect.void).pipe(
      Effect.andThen(
        runs.inSession(
          Effect.gen(function* () {
            const held = runs.get(runId);
            if (held === undefined) return REFUSED;
            const facts = yield* (yield* SessionLog).facts(runId);
            if (facts?.activation == null) return REFUSED;
            if (facts.end === null)
              return { activation: facts.activation.commit };
            yield* held.drained;
            return null;
          }),
        ),
      ),
      // A run this resume cannot read is refused, and the read's failure
      // is logged rather than read as an ordinary refusal.
      Effect.catch((error) =>
        logFailure(
          CHANNEL,
          `Could not read run ${runId} to join its opening; the resume is refused.`,
        )(error).pipe(Effect.as(REFUSED)),
      ),
    ),
  );

/** An external agent's conversation resumes for the messages queued on
 *  it, on the thread its last report names: with none queued there is
 *  nothing to ask it. */
const externalEntry = Effect.fn('resumeRun.externalEntry')(function* (
  runId: RunId,
  agent: string,
  { config, report }: Effect.Success<ReturnType<typeof openResume>>,
) {
  const input = yield* (yield* Inbox).read(runId);
  if (input.followUps.length === 0)
    return yield* new ResumeNotOpened({ failed: { kind: 'notResumable' } });
  return {
    kind: 'resume',
    agent,
    config,
    previous: report,
  } satisfies ExternalEntry;
});

/** The resume's decision, on the run's fiber before it opens: the run's
 *  stored configuration, start and last report, or the refusal it fails
 *  with. */
const openResume = Effect.fn('resumeRun.open')(function* (runId: RunId) {
  const refuse = ({ failed }: ResumeRefused) =>
    Effect.fail(new ResumeNotOpened({ failed }));
  const inbox = yield* Inbox;
  // The run's facts, read once: every decision below, and the opening's
  // (`ExecuteAgentOptions.entry`, its resume case), is made from them.
  // The read fails on a row this build cannot use, wherever it sits.
  const read = yield* Effect.result((yield* SessionLog).facts(runId));
  if (Result.isFailure(read))
    return yield* Effect.flatMap(refusalFor(read.failure, runId), refuse);
  const facts = read.success;
  // Deleted while that read ran.
  if ((yield* inbox.read(runId)).inputClosed) return yield* refuse(REFUSED);
  // Nothing to continue from: no `run.start`, no configuration, or a run
  // that does not continue from its rows (a process).
  const continuation = continuationOf(facts);
  if (continuation.kind !== 'checkpoint')
    return yield* refuse({ failed: continuation });
  const config = agentConfigOf(facts);
  const stored = facts?.start;
  // Never taken: `continuationOf` answers `finished` for a run with no
  // `run.start` or configuration, and a run that continues from its rows
  // is an agent's. It narrows the types alone.
  if (config === null || stored == null)
    return yield* refuse({ failed: { kind: 'finished' } });
  // Its parent, less one the store no longer lists: the run's edge for
  // this activation, taken from its rows, never from its caller.
  const edge = stored.parent?.id;
  const start =
    edge === undefined || (yield* getRunRecords(edge).exists())
      ? stored
      : { ...stored, parent: null };
  return { config, start, report: facts?.report ?? null };
});
