/**
 * How a run ends: the one verdict of its outcome ({@link endVerdict}), and
 * the one end both run programs commit with it ({@link commitEnd}), a
 * native run's terminal ({@link endRun}) and a process child's
 * (`processRun.ts`), which commits the run's `run.end` and report in one
 * transaction. Callers read that end.
 */
import { Cause, Clock, Context, Effect, Exit } from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import { logSdkError } from '@agent/trace/traceLogs';
import {
  endRunRows,
  RUN_LIFECYCLE_CHANNEL,
  type AwayRecipient,
  type EndError,
  type RunEnding,
} from '@agent/storage/runLifecycle';
import { classifyAgentError } from '@common/errors/sdkError/providerErrorFormat';
import { logFailure, withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import {
  type CellError,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { configRow } from '@shared/session/runFacts';
import { runViewOf } from '@shared/session/sessionView';
import {
  runEndErrorMessage,
  runIdentityName,
  type RunEnd,
  type RunEndError,
  type RunId,
  type RunOutcome,
  type ChildRunDelivery,
  emptyRunEndOutput,
  RUN_OUTCOME,
  ToolError,
} from '@shared/schemas';
import { ensureError } from '@utils/errors/errorMessage';
import { outcomeFromCause } from './causeReading';
import { childEndReport, type RunReport } from './childDelivery';
import { openProject } from './peerSessions';
import { RunRegistry, type AgentRunServices } from './runRegistry';
import type { RunLaunch } from './run/AgentRun';

/** How a run ends, as {@link endVerdict} decides it. */
interface EndVerdict {
  /** The outcome the run's `run.end` commits. */
  readonly outcome: RunOutcome;
  /** What the run's fiber failed with, a stopped run's failure included. */
  readonly thrown: Error | undefined;
  /** Rows the store refused: the run's error unless it has one of its
   *  own. */
  readonly lost: RunEnd['error'] | undefined;
}

/**
 * The one verdict of how a run ends, which both run programs read before
 * they build the run's report and commit its end ({@link commitEnd}); no
 * one decides the outcome again after it. From the fiber's exit: the
 * outcome it returned, or the cause it failed with. A failure cause with
 * any interrupt is a stop (`outcomeFromCause`), which outranks a failure:
 * the failure rides the cancelled end as its error. Why a stopped run
 * stopped is its `run.stop` row, not the exit's. From the store: rows it
 * refused (`log.lost`) fail the run unless a stop ended it, whoever ends
 * it.
 *
 * A run the session's close interrupted, with no stop asked, gets no
 * verdict (`null`) and no end: the run is left as its rows stand, to read
 * as interrupted, resumable, at the next open, as after a crash.
 */
export const endVerdict = Effect.fnUntraced(function* <E>(
  runId: RunId,
  exit: Exit.Exit<RunOutcome, E>,
): Effect.fn.Return<EndVerdict | null, CellError, RunRegistry | SessionLog> {
  const log = yield* SessionLog;
  if (
    Exit.isFailure(exit) &&
    Cause.hasInterrupts(exit.cause) &&
    (yield* (yield* RunRegistry).closing) &&
    (yield* log.facts(runId))?.stop == null
  ) {
    // Nobody reads this fiber's exit, so a failure beside the interruption
    // (a finalizer that failed as the close unwound it) is said here.
    if (!Cause.hasInterruptsOnly(exit.cause))
      yield* logFailure(
        RUN_LIFECYCLE_CHANNEL,
        `Run ${runId} also failed as the session closed`,
      )({ runId, error: Cause.squash(exit.cause) });
    return null;
  }
  const lost = yield* log.lost(runId);
  const returned = Exit.isSuccess(exit)
    ? exit.value
    : outcomeFromCause(exit.cause);
  const thrown =
    Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)
      ? undefined
      : ensureError(Cause.squash(exit.cause));
  if (returned === RUN_OUTCOME.CANCELLED) {
    // A stop that met a failure (a finalizer that died or failed as the
    // stop unwound it) is still a stop: the end says CANCELLED and carries
    // the failure, which is logged, not lost.
    if (thrown !== undefined)
      yield* logFailure(
        RUN_LIFECYCLE_CHANNEL,
        'A stopped run also failed',
      )({ runId, error: thrown });
    return { outcome: returned, thrown, lost };
  }
  return {
    outcome: lost === undefined ? returned : RUN_OUTCOME.FAILED,
    thrown,
    lost,
  };
});

/**
 * Send a committed end's report to the runs of other open projects that
 * asked for it. Each has its own store, so this follows the commit: a
 * project closed since, or a process that dies between the two, leaves the
 * report on this run alone.
 */
const reportAway = Effect.fn('reportAway')(function* (
  runId: RunId,
  delivery: ChildRunDelivery,
  recipients: readonly AwayRecipient[],
) {
  if (recipients.length === 0) return;
  const { workspace = '' } = yield* SessionRoots;
  const label =
    runViewOf(yield* (yield* SessionViewAccess).latest, runId)?.label ?? runId;
  yield* Effect.forEach(recipients, ({ id, project, uid }) =>
    Effect.gen(function* () {
      const peer = yield* openProject(project);
      const views = Context.get(peer, SessionViewAccess);
      yield* views.latest;
      const asker = views.record(id)?.start;
      if (asker?.uid !== uid)
        return yield* new ToolError('The run that asked was removed.');
      const result = yield* Context.get(peer, Inbox)
        .submit(id, {
          delivery,
          from: {
            kind: 'run',
            runId,
            elsewhere: { project: workspace, label },
          },
        })
        .pipe(Effect.provide(peer));
      if (result.status === 'failed')
        return yield* new ToolError(result.message);
    }).pipe(
      Effect.catch(
        logFailure(
          RUN_LIFECYCLE_CHANNEL,
          `Run ${runId}: its report did not reach run ${id} of ${project}. The report stays on the run`,
        ),
      ),
    ),
  );
});

/**
 * The one end both run programs commit, with the outcome their verdict
 * reached ({@link endVerdict}) and the report they built from it: the
 * `run.end` commits in one transaction with everything the end decides
 * (`endRunRows`), the report's delivery among them; an end the store
 * refused fails the fiber once, logged, and the run reads as interrupted
 * at its next open. Uninterruptible: a stop lands before this or after its
 * row, never inside.
 */
export const commitEnd = Effect.fn('commitEnd')(function* (
  runId: RunId,
  ending: RunEnding,
): Effect.fn.Return<void, EndError, AgentRunServices> {
  const ended = yield* endRunRows(runId, () => ending).pipe(
    Effect.tapError((unsaved) =>
      logFailure(
        RUN_LIFECYCLE_CHANNEL,
        `Run ${runId}: its end could not be saved`,
      )({
        runId,
        error: unsaved,
      }),
    ),
  );
  if (ended?.delivered.length)
    yield* (yield* RunRegistry).reported(runId, ended.delivered);
  if (ending.report) yield* reportAway(runId, ending.report, ended?.away ?? []);
  const resolved = ended?.outcome ?? ending.outcome;
  yield* Effect.logDebug(`Task completed with outcome: ${resolved}`).pipe(
    withLogChannel(RUN_LIFECYCLE_CHANNEL),
  );
}, Effect.uninterruptible);

/**
 * The run program's terminal, the run's one terminal writer: every way the
 * flow exits (a result, a reported failure, an escaped exception, a stop)
 * reaches this exactly once, as the exit of the one masked region the
 * program runs in. It ends the run through {@link commitEnd}, its report
 * with the delivery to the runs it worked for in the end's transaction
 * (`childEndReport`), whether the flow returned one or died. A root that
 * died is also logged here; the session's presenter shows its failure from the
 * `run.end` row, and the fiber's exit does not
 * restate it: nobody joins a run's fiber, and its failure means only that
 * the end was not saved. Uninterruptible, as that end is.
 */
export const endRun = Effect.fn('endRun')(function* <E>(
  ctx: RunLaunch,
  exit: Exit.Exit<RunReport, E>,
  /** The model switch the loop left before deciding, if any. */
  askedModel?: string,
): Effect.fn.Return<void, EndError, AgentRunServices> {
  const { runId } = ctx;
  const agentIdentifier = runIdentityName(ctx.entry.start.identity);
  const carried = Exit.isSuccess(exit) ? exit.value : undefined;
  const verdict = yield* endVerdict(
    runId,
    Exit.map(exit, (result) =>
      result.error ? RUN_OUTCOME.FAILED : result.outcome,
    ),
  );
  if (verdict === null) return;
  // The run's failure: the one its loop reported, as it stands, or the
  // cause it died with, classified, an unexpected one named by the agent
  // it stopped. Only a death is logged here: a model failure the loop
  // reports was logged where its call failed (`ModelInvoker`).
  let error: RunEndError | undefined = carried?.error;
  const { thrown } = verdict;
  if (thrown !== undefined) {
    const classified = classifyAgentError(thrown);
    error =
      classified.kind === 'unexpected'
        ? {
            kind: 'unexpected',
            message: `Error executing agent ${agentIdentifier}: ${classified.message}`,
          }
        : classified;
    // A root's failure is logged here; a child's is delivered to its
    // orchestrator, so a second wrapper error would blame the parent.
    if (ctx.entry.start.parent === null)
      yield* logSdkError(
        ctx.logger,
        runEndErrorMessage(error),
        thrown,
        `execute ${agentIdentifier}`,
      );
  }
  // The run's failure rides its report, the error its delivery reports: a
  // run that died before returning one reports that, root or child; one
  // with no failure of its own reports the rows the store refused.
  const report: RunReport = {
    outcome: verdict.outcome,
    output: carried?.output ?? emptyRunEndOutput(),
    error: error ?? verdict.lost,
  };
  yield* commitEnd(runId, {
    ...report,
    ...(askedModel !== undefined && {
      config: configRow(runId, ctx.config, {
        modelId: askedModel,
        backend: null,
      }),
    }),
    // What the run tells the runs it worked for.
    report: yield* childEndReport(
      ctx,
      report,
      verdict.outcome === RUN_OUTCOME.CANCELLED
        ? (yield* (yield* SessionLog).facts(runId))?.stop?.reason
        : undefined,
      (yield* Clock.currentTimeMillis) - ctx.startedAt,
    ),
  });
}, Effect.uninterruptible);
