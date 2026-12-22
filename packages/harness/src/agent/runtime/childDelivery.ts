/**
 * What a run's end tells the runs it worked for (a child's parent, and any
 * run whose message it took): its delivery, built once at the run's
 * terminal (`endRun`) from the run's report, kept rendered as the run's
 * `run.report` and queued typed on each recipient's input by the end
 * transaction (`endIn`). A subagent, or a root another run asked, delivers
 * its reply or its failure; a background script its calls' summary, its
 * failure, or, stopped by a person, a notice naming the run to resume; a
 * subagent stopped at its own spend cap says so, and one stopped any other
 * way delivers nothing.
 */
import { Effect } from 'effect';

import { RUN_LIFECYCLE_CHANNEL } from '@agent/storage/runLifecycle';
import { logFailure } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { DELIVERY_ATTRIBUTE, DELIVERY_FAMILY } from '@shared/deliveryTags';
import {
  backgroundScriptOf,
  programOf,
  RUN_OUTCOME,
  runEndErrorMessage,
  type ChildRunDelivery,
  type RunEnd,
  type RunEndError,
  type RunId,
  type RunStopReason,
} from '@shared/schemas';
import { escapeText } from '@shared/utils/xmlEscape';
import type { ToolRegistry } from '@tools/toolTable';
import { SessionViewAccess, SessionLog } from '@shared/session/runHistory';
import type { DatabaseReadFailed } from '@shared/session/database';

import { capReached } from './spendCap';
import type { RunLaunch } from './run/AgentRun';
import { scriptEndDelivery } from './scriptRun';

/** A subagent's context lines, after its wall time: its working directory. */
const contextLines = (workingDirectory: string | undefined): string[] =>
  workingDirectory
    ? [`<working-directory>${escapeText(workingDirectory)}</working-directory>`]
    : [];

/**
 * A run's report to its lifecycle, not an end: what it answered and edited,
 * and `failure`, the model failure its turn ended on, which the `run.end` row
 * records and a failed child's delivery words.
 */
export type RunReport = Pick<RunEnd, 'outcome' | 'output'> & {
  readonly failure?: RunEndError;
};

/**
 * What the end of a child that did not complete tells the run it worked
 * for, an awaited call's error or a background child's delivery alike: a
 * stop at its own spend cap or its failure. Null for any other stop, which
 * is its stopper's to report.
 */
export const unfinishedChildMessage = Effect.fn('unfinishedChildMessage')(
  function* (
    runId: RunId,
    label: string,
    end: Pick<RunEnd, 'outcome' | 'error'>,
    stop: RunStopReason | undefined,
  ): Effect.fn.Return<string | null, never, SessionViewAccess> {
    const named = `The agent run ${runId} for '${label}'`;
    if (end.outcome === RUN_OUTCOME.CANCELLED) {
      const capped = capReached(
        yield* (yield* SessionViewAccess).latest,
        runId,
        stop,
      );
      return capped === null ? null : `${named} ${capped}`;
    }
    return end.error === undefined
      ? `${named} ended ${end.outcome}.`
      : `${named} ended ${end.outcome}: ${runEndErrorMessage(end.error)}`;
  },
);

/**
 * The delivery a run's end makes, or null when it delivers nothing
 * (a stopped agent run, a script its awaiting call released).
 * If the report cannot be built, its recipient learns why.
 */
export const childEndReport = Effect.fn('childEndReport')(
  function* (
    ctx: RunLaunch,
    report: RunReport,
    stop: RunStopReason | undefined,
    wallTimeMs: number,
  ): Effect.fn.Return<
    ChildRunDelivery | null,
    DatabaseReadFailed,
    SessionRoots | SessionLog | SessionViewAccess | ToolRegistry
  > {
    const { runId, config } = ctx;
    const script = backgroundScriptOf(config);
    if (script !== null)
      return yield* scriptEndDelivery(
        runId,
        script.title,
        report.outcome,
        report.failure === undefined
          ? null
          : runEndErrorMessage(report.failure),
        stop,
        ctx.startedAt,
      );
    const delivery = {
      family: DELIVERY_FAMILY.agent,
      runId,
      wallTimeMs,
      lines: contextLines(ctx.workingDirectory),
    };
    const agent = { name: DELIVERY_ATTRIBUTE.agent, value: config.label };
    switch (report.outcome) {
      case RUN_OUTCOME.CANCELLED:
      case RUN_OUTCOME.FAILED: {
        const message = yield* unfinishedChildMessage(
          runId,
          config.label,
          { outcome: report.outcome, error: report.failure },
          stop,
        );
        return message === null
          ? null
          : { ...delivery, attributes: [agent], message };
      }
      case RUN_OUTCOME.COMPLETED: {
        // A completed run's value is its reply and the files its tool
        // calls touched; a program's names the program.
        const continued =
          ctx.entry.opening.kind === 'activate' &&
          (yield* (yield* SessionLog).last(runId, 'run.report')) !== null;
        const program = programOf(config);
        const { output } = report;
        return {
          ...delivery,
          attributes: [
            agent,
            ...(program === null
              ? []
              : [{ name: 'kind', value: program.name }]),
            { name: DELIVERY_ATTRIBUTE.status, value: report.outcome },
            // A run that reported before (resumed for a message after its
            // end) reports again: said on the envelope, so its parent tells
            // the two reports apart.
            ...(continued ? [{ name: 'continued', value: 'true' }] : []),
          ],
          output: { response: output.response, files: output.files },
        };
      }
    }
  },
  (built, { runId, config }, report) =>
    Effect.catch(built, (unbuilt) =>
      Effect.as(
        logFailure(
          RUN_LIFECYCLE_CHANNEL,
          `Run ${runId}: its report could not be built`,
        )({
          runId,
          error: unbuilt,
        }),
        {
          family:
            backgroundScriptOf(config) === null
              ? DELIVERY_FAMILY.agent
              : DELIVERY_FAMILY.script,
          runId,
          message: `The run ${runId} ended ${report.outcome}, but its report could not be built: ${unbuilt.message}`,
        } satisfies ChildRunDelivery,
      ),
    ),
);
