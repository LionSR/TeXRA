/**
 * A run's spend cap: the amount its launch named (`run.start.maxCostUsd`),
 * which the session view carries beside what the run and every run under
 * it have spent (`treeUsage`).
 *
 * One watcher per session holds every run to its cap, whoever launched it
 * and whether or not a call waits for it. The cap is a fact of the run, so
 * a run resumed after it reached its cap is stopped again: more spend takes
 * a new run. The cap is read after each priced reply commits, never before
 * a request, so the tree can pass it by the replies in flight when it is
 * reached.
 */
// Third-party imports
import { Effect, Iterable, Stream } from 'effect';

// Local imports
import { RunRegistry } from '@agent/runtime/runRegistry';
import { logFailure } from '@logger/effectLog';
import type { RunId, RunStopReason } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  runViewOf,
  ancestorRuns,
  childRuns,
  requireRun,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';

const CHANNEL = 'spendCap';

/** The runs still open at or under `run`: itself, or under an ended run
 *  the runs it left running. */
function* openUnder(view: SessionListing, run: RunView): Generator<RunView> {
  if (run.standing.kind !== 'ended') {
    yield run;
    return;
  }
  if (run.rollup.open > 0)
    for (const child of childRuns(view, run)) yield* openUnder(view, child);
}

/** The open runs a reached cap stops. A stop covers the runs under the one
 *  it names, so each capped tree is named once, at its top open runs. */
function* toStop(view: SessionListing): Generator<RunView> {
  for (const id of view.atCap) yield* openUnder(view, requireRun(view, id));
}

/** The run's cap and its parents' caps, nearest first, with the spending
 *  each cap covers. */
export function capsOver(view: SessionListing, runId: RunId) {
  const self = runViewOf(view, runId);
  if (self === undefined) return [];
  const caps = [];
  for (const run of Iterable.prepend(ancestorRuns(view, self), self)) {
    if (run.maxCostUsd === null) continue;
    caps.push({
      runId: run.id,
      maxCostUsd: run.maxCostUsd,
      spentUsd: run.treeUsage.cost,
    });
  }
  return caps;
}

/**
 * Stops each run that has reached its cap, with the runs under it, for as
 * long as the session's view changes. A stop already asked records nothing
 * a second time, so a view that changes while one commits asks again at no
 * cost.
 */
export const stopRunsAtCap: Effect.Effect<
  void,
  never,
  RunRegistry | SessionViewAccess
> = Effect.gen(function* () {
  const { capped } = yield* SessionViewAccess;
  const runs = yield* RunRegistry;
  yield* Stream.runForEach(capped, (view) =>
    Effect.forEach(
      new Set(toStop(view)),
      (run) =>
        runs
          .stop(run, 'cap')
          .pipe(
            Effect.catch(
              logFailure(
                CHANNEL,
                `Run ${run.id}: its stop at its spend cap was not recorded`,
              ),
            ),
          ),
      { discard: true },
    ),
  );
});

/** A spend or a cap as a model reads it: dollars to four significant digits. */
export const formatSpendUsd = (usd: number): string =>
  `$${Number(usd.toPrecision(4))}`;

/** The sentence for a run stopped at its own cap, or null when `stop` was
 *  not a cap's or the cap reached was a run's above it. */
export function capReached(
  view: SessionListing,
  runId: RunId,
  stop: RunStopReason | undefined,
): string | null {
  const run = runViewOf(view, runId);
  if (stop !== 'cap' || run === undefined || run.maxCostUsd === null)
    return null;
  const { cost } = run.treeUsage;
  if (cost < run.maxCostUsd) return null;
  return `reached its spend cap of ${formatSpendUsd(run.maxCostUsd)} before it finished (spent ${formatSpendUsd(cost)}, the runs it started included); its run was stopped.`;
}
