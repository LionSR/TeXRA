import { Cause, Effect, Result } from 'effect';

import { RUN_OUTCOME, type RunId, type RunOutcome } from '@shared/schemas';

import type { DatabaseWriteFailed } from '@shared/session/database';
import {
  findStorageWriteError,
  runWriteError,
  type RunHistoryRefused,
} from '@shared/session/runHistory';

/**
 * The one verdict of how a run that did not return ended, from its failure
 * cause: a stop outranks a failure, and any interrupt in the cause is a
 * stop, even when a finalizer then failed (`Interrupt` + `Die`), so every
 * terminal row agrees.
 *
 * This is the only place a mixed cause is read as an outcome. Elsewhere
 * `Cause.hasInterruptsOnly` asks another question, whether anything besides
 * the interrupt is left to report: the run's end carries the failure beside
 * its stop (`endVerdict`'s `thrown`), and a handler or a background fiber
 * stays silent on an interrupt alone and reports a failure beside one.
 */
export function outcomeFromCause(cause: Cause.Cause<unknown>): RunOutcome {
  return Cause.hasInterrupts(cause)
    ? RUN_OUTCOME.CANCELLED
    : RUN_OUTCOME.FAILED;
}

/**
 * `effect`, ending in a defect where it would end in an interrupt nobody
 * asked its fiber for: it waited for a fiber something else interrupted. A
 * stop or the session's close interrupts the waiting fiber itself, which then
 * runs no handler, so every interrupt left in the exit is one of those.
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
 * What a failed cause of run `runId`'s work means for the run, asked in one
 * order: an interrupt wins over anything beside it (`outcomeFromCause`); a
 * write the store refused ends the run whatever failed beside it (as the
 * run's rejection, {@link runWriteError}); then the first typed error; with
 * none, the defect `Cause.squash` picks.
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
