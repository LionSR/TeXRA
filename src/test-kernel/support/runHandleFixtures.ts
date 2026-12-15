import { Deferred, Effect } from 'effect';

// Local imports
import {
  openedRun,
  type RunRegistry,
  type AgentRunServices,
} from '@agent/runtime/runRegistry';
import type { RunId } from '@shared/schemas';

/** A run started at `runs`' door with nothing to open, and awaited: the
 *  caller's interruption stops it. Its parent, when it has one, is the
 *  view's (`run.start` published first). */
export function startAwaited<A, E, R extends AgentRunServices>(
  runs: RunRegistry['Service'],
  runId: RunId,
  program: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | Error> {
  return Effect.gen(function* () {
    // The run's exit, as its end receives it: a launch answers its opening
    // alone, so the run's own result is handed over here.
    const ended = yield* Deferred.make<A, E>();
    yield* runs.start(
      runId,
      Effect.succeed(
        openedRun(undefined, program, (exit) =>
          Effect.andThen(Deferred.done(ended, exit), exit),
        ),
      ),
    );
    return yield* Deferred.await(ended).pipe(
      Effect.onInterrupt(() =>
        Effect.andThen(
          Effect.sync(() => runs.interrupt(runId)),
          runs.awaitDrained(runId),
        ),
      ),
    );
  });
}
