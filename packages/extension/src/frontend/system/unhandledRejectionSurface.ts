/**
 * The last-resort surface for an `Error` rejected in this extension's own
 * code that nothing owned: log it, tell the user, then rethrow so the host
 * still takes Node's fatal path. Any other rejection is left to the host.
 */
// Node imports
import { pathToFileURL } from 'node:url';

// Third-party imports
import { Effect, Queue } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { formatFatalErrorDetail } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { effectDiagnosticsLayer, IS_WINDOWS } from '@texra-ai/worldline/node';
import { ensureError } from '@texra-ai/worldline/schemas';
import {
  FATAL_ERROR_HEADLINE,
  FATAL_ERROR_REPORT_LINE,
} from '@ui/copy/fatalError';

/** The extension entry's own channel. */
const CHANNEL = 'extension';

/**
 * Install the listener for the activation's scope. A process listener fires
 * outside any fiber, so it hands each entry to a fiber of that scope, which
 * logs it with the diagnostics the runtime would serve (the runtime may not
 * exist yet). The listener is acquired after the fork, so it is removed
 * before the fiber is interrupted.
 *
 * VS Code runs every extension in one host process, so the listener hears
 * their rejections too. It acts only on an error whose stack enters
 * `extensionPath`, this extension's install directory; any other is another
 * extension's, which the host logs itself.
 */
export const installUnhandledRejectionSurface = Effect.fn(
  'installUnhandledRejectionSurface',
)(function* (extensionPath: string) {
  // Each entry ends the host on the next tick (below), so a few at most are
  // ever waiting; one past the bound is dropped, since the log is its only
  // reporter.
  const entries = yield* Queue.dropping<{
    readonly message: string;
    readonly data: unknown;
  }>(64);
  yield* Effect.forkScoped(
    Effect.forever(
      Queue.take(entries).pipe(
        Effect.flatMap(({ message, data }) =>
          Effect.logError(message).pipe(Effect.annotateLogs({ data })),
        ),
      ),
    ).pipe(
      withLogChannel(CHANNEL),
      Effect.provide(effectDiagnosticsLayer('Trace')),
    ),
  );
  const logError = (message: string, data: unknown): void => {
    Queue.offerUnsafe(entries, { message, data });
  };
  // A frame of an ES module names its file by URL. Windows paths differ in
  // case between the install directory VS Code reports and the frames Node
  // prints.
  const comparable = (text: string): string =>
    IS_WINDOWS ? text.toLowerCase() : text;
  const ownDirectory = comparable(pathToFileURL(extensionPath).href);
  const report = (error: unknown) => {
    if (
      !(error instanceof Error) ||
      !comparable(error.stack ?? '').includes(ownDirectory)
    ) {
      return;
    }
    logError('Unhandled extension-host rejection', error);
    void vscode.window
      .showErrorMessage(
        `${FATAL_ERROR_HEADLINE}: ${formatFatalErrorDetail(error)}\n${FATAL_ERROR_REPORT_LINE}`,
      )
      .then(undefined, (notificationError: unknown) => {
        logError(
          'Failed to display unhandled rejection error',
          notificationError,
        );
      });
    // Installing an unhandled-rejection listener otherwise suppresses Node's
    // default fatal path. The host must not continue after an unowned failure.
    setImmediate(() => {
      throw ensureError(error);
    });
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on('unhandledRejection', report)),
    () => Effect.sync(() => process.off('unhandledRejection', report)),
  );
});
