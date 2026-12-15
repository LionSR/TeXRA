import { HashMap, Effect } from 'effect';
import { SessionRequests } from '@agent/runtime/requests';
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
  const requests = yield* SessionRequests;
  // The listing as the store holds it at open: a run launched since is
  // held here, which the closer leaves alone. Each deletion gates on it.
  const listed = yield* (yield* SessionViewAccess).latest;
  for (const { id, identity, outcome } of HashMap.values(listed.runs)) {
    if (identity.kind !== 'process' || outcome === null) continue;
    yield* requests
      .request({ kind: 'run.delete', runId: id }, listed)
      .pipe(Effect.catch((error) => retained({ runId: id, error })));
  }
});
