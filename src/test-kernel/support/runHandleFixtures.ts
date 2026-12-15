import { Deferred, Effect, FiberSet, type Scope } from 'effect';

// Local imports
import {
  openedRun,
  type RunRegistry,
  type RunRegistryInit,
  type AgentRunServices,
} from '@agent/runtime/runRegistry';
import type { RunServices } from '@agent/runtime/ToolServices';
import type { RunId } from '@shared/schemas';

/** A registry's launch door over the calling fiber's process services,
 *  standing in for the session context the session layer forks runs from:
 *  the runs it starts end with the calling scope, as a session's end with
 *  the session. */
export const testRunFork: Effect.Effect<
  RunRegistryInit['fork'],
  never,
  RunServices | Scope.Scope
> = Effect.map(
  FiberSet.makeRuntime<RunServices>(),
  // A test registry stands for no session, so what it starts reads none of
  // a session's services but the roots its caller provides.
  (fork): RunRegistryInit['fork'] =>
    (_runId, effect) =>
      // cast: nothing the runtime starts asks for another session service.
      fork(effect as Effect.Effect<never, never, RunServices>),
);

/** A test registry's launches open on the calling fiber, which stands for
 *  the session ({@link testRunFork}). */
export const testRunInSession: RunRegistryInit['inSession'] = <A, E>(
  effect: Effect.Effect<A, E, unknown>,
) =>
  // cast: nothing a test registry opens asks for a session service.
  effect as Effect.Effect<A, E>;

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
