import { Cause, Effect, Result } from 'effect';

import { RUN_OUTCOME, type RunId, type RunOutcome } from '@shared/schemas';

import type { DatabaseWriteFailed } from '@shared/session/database';
import {
  findStorageWriteError,
  runWriteError,
  type RunHistoryRefused,
} from '@shared/session/runHistory';

/**
 * How a run that did not return ended: any interrupt in the cause is a stop,
 * even when a finalizer then failed. `Cause.hasInterruptsOnly` asks another
 * question: whether anything besides the interrupt is left to report.
 */
export function outcomeFromCause(cause: Cause.Cause<unknown>): RunOutcome {
  return Cause.hasInterrupts(cause)
    ? RUN_OUTCOME.CANCELLED
    : RUN_OUTCOME.FAILED;
}

/**
 * `effect`, ending in a defect where it would end in an interrupt nobody asked
 * its fiber for: it waited for a fiber something else interrupted. A stop
 * interrupts the waiting fiber itself, which then runs no handler.
 */
export const dieOfForeignInterrupt = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.catchCauseIf(effect, Cause.hasInterrupts, (cause) => {
    const rest = cause.reasons.filter(
      (reason) => !Cause.isInterruptReason(reason),
    );
    return rest.length === 0
      ? Effect.die(new Error('Something it was waiting for was interrupted.'))
      : Effect.failCause(Cause.fromReasons(rest));
  });

/**
 * What a failed cause of run `runId`'s work means for the run: an interrupt
 * wins over anything beside it; then a write the store refused, as the run's
 * rejection; then the first typed error; with none, the defect `Cause.squash`
 * picks.
 */
export const readCause = <E>(
  runId: RunId,
  cause: Cause.Cause<E>,
):
  | { readonly kind: 'interrupted' }
  | {
      readonly kind: 'refused';
      readonly rejection: DatabaseWriteFailed | RunHistoryRefused;
    }
  | { readonly kind: 'error'; readonly error: E }
  | { readonly kind: 'defect'; readonly defect: unknown } => {
  if (outcomeFromCause(cause) === RUN_OUTCOME.CANCELLED)
    return { kind: 'interrupted' };
  const refused = findStorageWriteError(cause);
  if (refused)
    return { kind: 'refused', rejection: runWriteError(runId, refused) };
  const found = Cause.findError(cause);
  return Result.isSuccess(found)
    ? { kind: 'error', error: found.success }
    : { kind: 'defect', defect: Cause.squash(cause) };
};
