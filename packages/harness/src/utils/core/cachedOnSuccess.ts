// Third-party imports
import { Duration, Effect, Exit } from 'effect';

/**
 * Run `self` at most once at a time and keep its value once it succeeds. A
 * failure is kept for no time, so the next read runs `self` again:
 * `Effect.cached` would hand every later reader the first failure.
 */
export const cachedOnSuccess = <A, E, R>(
  self: Effect.Effect<A, E, R>,
): Effect.Effect<Effect.Effect<A, E, R>> =>
  Effect.cachedWithTTL(self, (exit) =>
    Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
  );
