import { HashMap, Effect } from 'effect';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { logFailure } from '@logger/effectLog';
import { SessionViewAccess } from '@shared/session/runHistory';

const retained = logFailure(
  'LeftoverRunSweep',
  'A background shell was retained because automatic deletion was refused.',
);

/**
 * The background shells of the cohort captured before session open that
 * ended, removed: a shell is not resumable, and its end gave its parent
 * its result. One left with no end is its parent's to end as it
 * resumes (`endLeftoverChildren`).
 */
export const sweepLeftoverRuns = Effect.gen(function* () {
  const runs = yield* RunRegistry;
  // The listing as the store holds it at open: a run launched since is
  // held here, which the closer leaves alone. Each deletion gates on it.
  const listed = yield* (yield* SessionViewAccess).latest;
  for (const run of HashMap.values(listed.runs)) {
    if (run.identity.kind !== 'process' || run.standing.kind !== 'ended')
      continue;
    yield* runs
      .remove(run)
      .pipe(Effect.catch((error) => retained({ runId: run.id, error })));
  }
});
