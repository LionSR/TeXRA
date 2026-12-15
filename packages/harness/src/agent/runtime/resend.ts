/**
 * The pause before an automatic resend of a model call, as Codex waits it
 * out: each call counts its own failures, and no state is shared between
 * calls, runs or projects.
 */
import { Effect, Random } from 'effect';
import { ModelError } from '@texra-ai/llm';

/** The first resend's pause, doubled per failure of the same call. */
const RESEND_BASE_MS = 1000;

const RESEND_MAX_MS = 5 * 60 * 1000;

/**
 * The symmetric jitter on either side of the exponential delay. Deliberately
 * not `Schedule.jittered`, which scales by [0.8, 1.2]; the resend wants ±20 %
 * under the cap so jitter can never push the pause past {@link RESEND_MAX_MS}.
 */
const JITTER_FRACTION = 0.2;

/**
 * The pause before resending a call after its `failures`-th failure,
 * `error`: as long as the provider asked (`retryAfterMs`), else a jittered
 * exponential backoff from one second — `RESEND_BASE_MS * 2^(failures-1)`,
 * capped at `RESEND_MAX_MS`, then randomized by ±20 % and capped again so the
 * jitter cannot push it past the cap. The uniform draw is Effect's `Random`,
 * so a test fixes the jitter through that reference rather than the global
 * `Math.random`.
 */
export const resendDelayMs = (
  error: unknown,
  failures: number,
): Effect.Effect<number> =>
  error instanceof ModelError && error.retryAfterMs !== undefined
    ? Effect.succeed(error.retryAfterMs)
    : Effect.map(Random.next, (draw) => {
        const exponential = Math.min(
          RESEND_MAX_MS,
          RESEND_BASE_MS * 2 ** Math.max(0, failures - 1),
        );
        const jitter = 1 - JITTER_FRACTION + draw * 2 * JITTER_FRACTION;
        return Math.min(RESEND_MAX_MS, Math.round(exponential * jitter));
      });

/** The line a resend loop says before the `delayMs` pause it computed. Both
 *  loops (the off-rows call in `run/modelCall`, and the turn in
 *  `ModelInvoker`) word it from here. */
export const resendWaitMessage = (delayMs: number): string =>
  `Model request failed; automatic retry in ${delayMs}ms.`;
