/**
 * A background script's run: the `script` call a parent sent to the
 * background, made by a child run of its own (`AgentConfig.script`). The run
 * is the native tool-use program whose one response is that call, which a
 * resume settles as outcome unknown as it does a foreground script's. This
 * is what it tells its parent at its end (`childEndReport`): the reading of
 * its rows that summarizes it (its calls, the files they wrote, what its
 * children spent), as its result, its failure, or the notice a person's stop
 * leaves.
 */
import { Clock, Effect } from 'effect';

import { runViewOf } from '@shared/session/sessionView';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { DELIVERY_FAMILY } from '@shared/deliveryTags';
import {
  RUN_OUTCOME,
  type ChildRunDelivery,
  type RunId,
  type RunOutcome,
  type RunStopReason,
  type ScriptDeliverySummary,
} from '@shared/schemas';
import { tallyTotal } from '@shared/transcript/scriptCall';

/** What a script that did not finish leaves the conversation to do: a
 *  resume would settle it as outcome unknown, so only a new call runs it. */
const RUN_AGAIN_HINT =
  'Nothing continues it on its own. Call the script again if its work is still needed.';

/**
 * What a background script's run delivers at its end: its calls' result
 * and summary when the script ran to its result; its failure otherwise
 * (the script call's error, the run's own, or a run that ended with no
 * result); and, stopped, the notice a person's stop leaves (what it had
 * done), or nothing when the call awaiting it released it.
 */
export const scriptEndDelivery = Effect.fn('scriptRun.endDelivery')(function* (
  runId: RunId,
  title: string,
  outcome: RunOutcome,
  /** The run's own failure, when it ended failed. */
  failure: string | null,
  /** Why a stopped run stopped. */
  stopReason: RunStopReason | undefined,
  /** When this launch or resume of the run started. */
  startedAt: number,
): Effect.fn.Return<
  ChildRunDelivery | null,
  DatabaseReadFailed,
  SessionLog | SessionViewAccess
> {
  if (outcome === RUN_OUTCOME.CANCELLED && stopReason !== 'user') return null;
  const { script, calls, files } = yield* (yield* SessionLog).scriptCalls(
    runId,
  );
  const view = yield* (yield* SessionViewAccess).latest;
  const now = yield* Clock.currentTimeMillis;
  // A call with no result is counted cancelled.
  const tally = { ok: 0, failed: 0, cancelled: 0, skipped: 0 };
  for (const call of calls) {
    switch (call.status) {
      case 'completed':
        tally.ok += 1;
        break;
      case 'unfinished':
        tally.cancelled += 1;
        break;
      case 'failed':
      case 'skipped':
        tally[call.status] += 1;
        break;
      default:
        call satisfies never;
    }
  }
  // The summary line, applied from its rows: the tally of its calls, what
  // the runs under it spent, how long this launch or resume has run (never
  // an idle gap), the files its subagent calls wrote, and the cause when it
  // failed.
  const summary = (
    ended: ScriptDeliverySummary['outcome'],
    errorCause: string | null,
  ): ScriptDeliverySummary => ({
    name: title,
    outcome: ended,
    sectionCount: new Set(calls.flatMap(({ section }) => section ?? [])).size,
    tally,
    costUsd: runViewOf(view, runId)?.treeUsage.cost ?? 0,
    durationMs: Math.max(0, Math.round(now - startedAt)),
    files,
    errorCause,
  });
  const delivery = {
    family: DELIVERY_FAMILY.script,
    runId,
    attributes: [{ name: 'title', value: title }],
  };
  if (outcome === RUN_OUTCOME.CANCELLED) {
    const stopped = summary('stopped', null);
    return {
      ...delivery,
      summary: stopped,
      message: `The script '${title}' was stopped after ${stopped.tally.ok} of ${tallyTotal(stopped.tally)} calls. ${RUN_AGAIN_HINT}`,
    };
  }
  if (outcome === RUN_OUTCOME.COMPLETED && script?.status === 'executed')
    return {
      ...delivery,
      response: script.output ?? '',
      summary: summary('completed', null),
    };
  const cause =
    script?.status === 'error'
      ? script.error
      : (failure ?? 'The script ended without a result.');
  return {
    ...delivery,
    summary: summary('failed', cause),
    message: failure === null ? cause : `${cause}\n${RUN_AGAIN_HINT}`,
  };
});
