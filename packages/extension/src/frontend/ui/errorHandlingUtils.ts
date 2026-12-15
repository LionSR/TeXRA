// Third-party imports
import { Cause, Effect } from 'effect';

// Local imports
import { formatError } from '@texra-ai/worldline/schemas';
import { vscodeOpener } from '@frontend/hosts/VscodeExternalOpener';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { ToolMissing } from '@texra/utils/system/toolChecks';
import { texraGuideUrl } from '@ui/copy/guide';

/**
 * Present a notice and keep these helpers' own failure channel empty.
 *
 * Their contract is "log this line and tell the user"; VS Code's message
 * machinery refusing the toast is a fault worth its own log line, not a
 * reason for every call site to grow an error case for something it could
 * only log anyway.
 *
 * None of these helpers names a log channel: their lines take the channel
 * of the program that calls them (`withLogChannel` at its entry).
 */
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

const INSTALL_GUIDE_ACTION = 'View Installation Guide';

/**
 * Log a formatted error message and display it to the user. A missing tool's
 * message carries its install steps, and the notice offers the installation
 * guide: this is where the editor shows every `ToolMissing`.
 */
export function showLoggedErrorMessage(
  prefix: string,
  err: unknown,
): Effect.Effect<void> {
  if (!(err instanceof ToolMissing))
    return showLoggedMessage(formatError(prefix, err));
  // Whole, not truncated as `formatError` would: the install steps are the
  // point of the notice.
  const message = `${prefix}: ${err.message}`;
  return Effect.gen(function* () {
    yield* Effect.logError(message);
    const choice = yield* announce(
      vscodeUi.ask('error', message, { items: [INSTALL_GUIDE_ACTION] }),
    );
    if (choice === INSTALL_GUIDE_ACTION)
      yield* vscodeOpener
        .openExternal(texraGuideUrl('installation'))
        .pipe(
          Effect.catch((error) =>
            Effect.logError('Could not open the installation guide').pipe(
              Effect.annotateLogs({ data: error }),
            ),
          ),
        );
  });
}

// A notice with no action has nothing to answer, but VS Code finishes its
// promise only when the user dismisses it; the two helpers below show it on
// a fiber of its own, so the caller (a command an `executeCommand` caller
// awaits) does not wait for the dismissal.

/** Log a pre-formatted message and display it to the user as an error,
 *  without waiting for the notice to be dismissed. */
export const showLoggedMessage = Effect.fn('showLoggedMessage')(function* (
  message: string,
): Effect.fn.Return<void> {
  yield* Effect.logError(message);
  yield* vscodeUi.notify('error', message);
});

/** Log a message and display it to the user as an information notification,
 *  without waiting for the notice to be dismissed. */
export const showLoggedInfoMessage = Effect.fn('showLoggedInfoMessage')(
  function* (message: string): Effect.fn.Return<void> {
    yield* Effect.logInfo(message);
    yield* vscodeUi.notify('info', message);
  },
);
