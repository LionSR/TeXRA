// Third-party imports
import { Cause, Effect } from 'effect';

// Local imports
import { formatError } from '@texra-ai/worldline/schemas';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';

/** Present a notice; one VS Code cannot show is logged, on the caller's
 *  channel. */
export function announce<A>(
  notice: Effect.Effect<A, { readonly message: string }>,
): Effect.Effect<A | undefined> {
  return notice.pipe(
    Effect.catch((failure) =>
      Effect.logError(
        `Could not show the notification: ${failure.message}`,
      ).pipe(Effect.as(undefined)),
    ),
  );
}

/**
 * A program's last handler: `report` gets what it failed or died with, as one
 * error, so a defect is reported like a failure. An interrupt is the window
 * or the view closing, not a failure: it is raised again and reports nothing.
 */
export const reportingFailure =
  <R2>(report: (error: unknown) => Effect.Effect<unknown, never, R2>) =>
  <E, R>(
    program: Effect.Effect<void, E, R>,
  ): Effect.Effect<void, never, R | R2> =>
    Effect.catchCause(program, (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.asVoid(report(Cause.squash(cause))),
    );

/** Log a formatted error message and display it to the user. */
export const showLoggedErrorMessage = (
  prefix: string,
  err: unknown,
): Effect.Effect<void> => showLoggedMessage(formatError(prefix, err));

/** Log a pre-formatted message and display it to the user as an error,
 *  without waiting for the notice to be dismissed. */
export const showLoggedMessage = Effect.fn('showLoggedMessage')(function* (
  message: string,
) {
  yield* Effect.logError(message);
  yield* vscodeUi.notify('error', message);
});

/** Log a message and display it to the user as an information notification,
 *  without waiting for the notice to be dismissed. */
export const showLoggedInfoMessage = Effect.fn('showLoggedInfoMessage')(
  function* (message: string) {
    yield* Effect.logInfo(message);
    yield* vscodeUi.notify('info', message);
  },
);
