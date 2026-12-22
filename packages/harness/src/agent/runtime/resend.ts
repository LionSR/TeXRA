/**
 * The one automatic resend of a model call, a turn's (`ModelInvoker`) or one
 * off the rows (`run/modelCall`), as Codex does it: each call counts its own
 * failures, and no state is shared between calls, runs or projects.
 */
import { Clock, Effect, Random, Result } from 'effect';
import { ModelError } from '@texra-ai/llm';

import { withLogChannel } from '@logger/effectLog';

const CHANNEL = 'modelResend';

/** The first resend's pause, doubled per failure of the same call. */
const RESEND_BASE_MS = 1000;

const RESEND_MAX_MS = 5 * 60 * 1000;

/**
 * The symmetric jitter on either side of the exponential delay: the scaling
 * factor lands in [0.8, 1.2). The math stays inline rather than using
 * `Schedule.jittered` (whose default factor is the same range):
 * {@link resendDelayMs} re-caps the jittered value at {@link RESEND_MAX_MS},
 * so a large delay plus jitter can never exceed the cap, which the `Schedule`
 * transform would not.
 */
const JITTER_FRACTION = 0.2;

/**
 * The pause before resending a call after its `failures`-th failure: as
 * long as the provider asked (`retryAfterMs`), else a jittered
 * exponential backoff from one second. The uniform draw is Effect's
 * `Random`, so a test fixes the jitter through that reference.
 */
const resendDelayMs = (
  { retryAfterMs }: ModelError,
  failures: number,
): Effect.Effect<number> =>
  retryAfterMs !== undefined
    ? Effect.succeed(retryAfterMs)
    : Effect.map(Random.next, (draw) => {
        const exponential = Math.min(
          RESEND_MAX_MS,
          RESEND_BASE_MS * 2 ** (failures - 1),
        );
        const jitter = 1 - JITTER_FRACTION + draw * 2 * JITTER_FRACTION;
        return Math.min(RESEND_MAX_MS, Math.round(exponential * jitter));
      });

/** A failed call about to be sent again. */
interface Resend {
  /** Why it failed. */
  readonly error: ModelError;
  /** Which resend comes next, of how many the call has. */
  readonly attempt: number;
  readonly of: number;
  /** When it is sent, in epoch milliseconds. */
  readonly at: number;
}

/**
 * `attempt`, made again after each failure llm says may pass, up to `retries`
 * more times. `during` is handed each pause to wait out, for a caller that
 * shows it.
 */
export const resending = <A, E, R>(
  attempt: Effect.Effect<A, E, R>,
  retries: number,
  during: (
    resend: Resend,
    pause: Effect.Effect<void>,
  ) => Effect.Effect<void> = (_resend, pause) => pause,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    for (let failures = 1; ; failures += 1) {
      const tried = yield* Effect.result(attempt);
      if (Result.isSuccess(tried)) return tried.success;
      const error = tried.failure;
      if (
        !(error instanceof ModelError) ||
        !error.retryable ||
        failures > retries
      )
        return yield* Effect.fail(error);
      const delayMs = yield* resendDelayMs(error, failures);
      yield* Effect.logDebug(
        `Model request failed; automatic retry in ${delayMs}ms.`,
      ).pipe(
        Effect.annotateLogs({ data: error.message }),
        withLogChannel(CHANNEL),
      );
      const at = (yield* Clock.currentTimeMillis) + delayMs;
      yield* during(
        { error, attempt: failures, of: retries, at },
        Effect.sleep(delayMs),
      );
    }
  });
