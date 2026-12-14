/**
 * The pause before an automatic resend of a model call, as Codex waits it
 * out: each call counts its own failures, and no state is shared between
 * calls, runs or projects.
 */
import { Effect, Random } from 'effect';
import { ModelError } from '@texra-ai/llm';

import { jitteredExponentialBackoffMs } from '@utils/core/backoffSchedule';

/** The first resend's pause, doubled per failure of the same call. */
const RESEND_BASE_MS = 1000;

const RESEND_MAX_MS = 5 * 60 * 1000;

/**
 * The pause before resending a call after its `failures`-th failure,
 * `error`: as long as the provider asked (`retryAfterMs`), else a jittered
 * exponential backoff from one second.
 */
export const resendDelayMs = (
  error: unknown,
  failures: number,
): Effect.Effect<number> =>
  error instanceof ModelError && error.retryAfterMs !== undefined
    ? Effect.succeed(error.retryAfterMs)
    : Effect.map(Random.next, (draw) =>
        jitteredExponentialBackoffMs(
          RESEND_BASE_MS,
          failures,
          RESEND_MAX_MS,
          draw,
        ),
      );

/** The line a resend loop says before the `delayMs` pause it computed. Both
 *  loops (the off-rows call in `run/modelCall`, and the turn in
 *  `ModelInvoker`) word it from here. */
export const resendWaitMessage = (delayMs: number): string =>
  `Model request failed; automatic retry in ${delayMs}ms.`;
