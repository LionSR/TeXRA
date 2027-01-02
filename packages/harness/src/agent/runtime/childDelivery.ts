/**
 * What a run's end tells the runs it worked for (a child's parent, and any run
 * whose message it took): its delivery, built once at the run's terminal
 * (`endRun`) and stored by the end's transaction (`endIn`).
 */
import { Effect } from 'effect';

import { RUN_LIFECYCLE_CHANNEL } from '@agent/storage/runLifecycle';
import { logFailure } from '@logger/effectLog';
import { SessionRoots } from '@platform/workspaceRoots';
import { DELIVERY_ATTRIBUTE, DELIVERY_FAMILY } from '@shared/deliveryTags';
import {
  backgroundScriptOf,
  programOf,
  RUN_OUTCOME,
  runEndErrorMessage,
  runIdentityName,
  type ChildRunDelivery,
  type RunEnd,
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

/**
 * A run's report to its lifecycle, not an end: what it answered and edited,
 * and `error`, the model failure its turn ended on, which the `run.end` row
 * records and a failed child's delivery words.
 */
export type RunReport = Pick<RunEnd, 'outcome' | 'output' | 'error'>;

/** Why a run was stopped, to follow its name in a sentence. */
export const stoppedBecause = Effect.fn('stoppedBecause')(function* (
  runId: RunId,
  stop: RunStopReason | undefined,
): Effect.fn.Return<string, never, SessionViewAccess> {
  switch (stop) {
    case 'cap':
      return capReached(yield* (yield* SessionViewAccess).latest, runId);
    case 'user':
      return 'was stopped by the user before it finished.';
    default:
      return 'was stopped before it finished.';
  }
});

/** What the end of a child that did not complete tells the run it worked
 *  for, an awaited call's error or a background child's delivery alike. */
export const unfinishedChildMessage = Effect.fn('unfinishedChildMessage')(
  function* (
    runId: RunId,
    label: string,
    end: Pick<RunEnd, 'outcome' | 'error'>,
    stop: RunStopReason | undefined,
  ): Effect.fn.Return<string, never, SessionViewAccess> {
    const named = `The agent run ${runId} for '${label}'`;
    if (end.outcome === RUN_OUTCOME.CANCELLED)
      return `${named} ${yield* stoppedBecause(runId, stop)}`;
    return end.error === undefined
      ? `${named} ended ${end.outcome}.`
      : `${named} ended ${end.outcome}: ${runEndErrorMessage(end.error)}`;
  },
);

/**
 * The delivery a run's end makes; the end drops it when its launcher stopped
 * the run (`endIn`). If the report cannot be built, its recipient learns why.
 */
export const childEndReport = Effect.fn('childEndReport')(
  function* (
    ctx: RunLaunch,
    report: RunReport,
    stop: RunStopReason | undefined,
    wallTimeMs: number,
  ): Effect.fn.Return<
    ChildRunDelivery,
    DatabaseReadFailed,
    SessionRoots | SessionLog | SessionViewAccess | ToolRegistry
  > {
    const { runId, config } = ctx;
    const { workingDirectory } = ctx.env;
    const script = backgroundScriptOf(config);
    if (script !== null)
      return yield* scriptEndDelivery(
        runId,
        script.title,
        report.outcome,
        report.error === undefined ? null : runEndErrorMessage(report.error),
        yield* stoppedBecause(runId, stop),
        wallTimeMs,
      );
    const delivery = {
      family: DELIVERY_FAMILY.agent,
      runId,
      wallTimeMs,
      lines: workingDirectory
        ? [
            `<working-directory>${escapeText(workingDirectory)}</working-directory>`,
          ]
        : [],
    };
    const name = runIdentityName(ctx.entry.start.identity);
    const agent = { name: DELIVERY_ATTRIBUTE.agent, value: name };
    switch (report.outcome) {
      case RUN_OUTCOME.CANCELLED:
      case RUN_OUTCOME.FAILED: {
        const message = yield* unfinishedChildMessage(
          runId,
          name,
          report,
          stop,
        );
        return { ...delivery, attributes: [agent], message };
      }
      case RUN_OUTCOME.COMPLETED: {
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
            // Resumed for a message after its end: said on the envelope, so its
            // parent tells the two reports apart.
            ...(continued ? [{ name: 'continued', value: 'true' }] : []),
          ],
          ...(output.response && { response: output.response }),
          files: output.files,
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
