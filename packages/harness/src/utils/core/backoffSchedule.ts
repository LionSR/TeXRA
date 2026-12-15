/**
 * The one `[1, 2)` randomized exponential backoff `Schedule`: retry `n`
 * (1-based) waits `base * 2^(n-1)`, scaled by a uniform factor in [1, 2).
 *
 * It is the window the HTTP retries (tool fetches, file downloads) were
 * tuned to under p-retry's `randomize: true`, and it is deliberately not
 * `Schedule.jittered`, which scales by [0.8, 1.2] instead and would cut the
 * mean wait before a 429/5xx retry by a third.
 *
 * {@link cappedBackoff} ceilings any inner `Schedule` at a fixed maximum delay.
 */
import { Duration, Effect, Random, Schedule } from 'effect';

/** Retry `n` (1-based) waits `base * 2^(n-1)`, scaled by a uniform factor
 *  in [1, 2): the window the HTTP retries are tuned to. */
export function randomizedExponentialBackoff(base: Duration.Input) {
  return Schedule.exponential(base).pipe(
    Schedule.modifyDelay(({ duration }) =>
      Effect.map(Random.next, (random) =>
        Duration.millis(Duration.toMillis(duration) * (1 + random)),
      ),
    ),
  );
}

/**
 * Cap an `inner` backoff `Schedule` at a ceiling: wait as `inner` says, but
 * never longer than `cap` between attempts. `Schedule.min` takes the shorter
 * of the two delays, so once `inner`'s delay grows past `cap` the fixed `cap`
 * wins — the idiomatic way to ceiling an exponential schedule.
 *
 * The `inner` schedule carries the growth and any jitter; a caller that wants
 * to stop retrying adds its own `Schedule.upTo(...)` at the use site.
 */
export function cappedBackoff<E = never, R = never>(
  inner: Schedule.Schedule<Duration.Duration, unknown, E, R>,
  cap: Duration.Input,
): Schedule.Schedule<Duration.Duration, unknown, E, R> {
  return Schedule.min([inner, Schedule.spaced(cap)]);
}
