// Third-party imports
import { Effect, Schema } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { showLoggedErrorMessage } from '@frontend/ui/errorHandlingUtils';

/** A VS Code command the extension dispatched and VS Code refused. */
class VscodeCommandRefused extends Schema.TaggedError<VscodeCommandRefused>()(
  'VscodeCommandRefused',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** Dispatch one VS Code command. The one lift of
 *  `vscode.commands.executeCommand`: a caller that answers with its own
 *  failure maps this one onto it. */
export function executeVscodeCommand<T = void>(
  commandId: string,
  ...args: unknown[]
): Effect.Effect<T | undefined, VscodeCommandRefused> {
  return Effect.tryPromise({
    try: () =>
      Promise.resolve(vscode.commands.executeCommand<T>(commandId, ...args)),
    catch: (cause) =>
      new VscodeCommandRefused({ message: toErrorMessage(cause), cause }),
  });
}

/** Execute a VS Code command, reporting a rejection once (on the
 *  caller's log channel) and answering `undefined` in its place. */
export function safeExecuteCommand<T>(
  command: string,
  args: unknown[] = [],
): Effect.Effect<T | undefined> {
  return executeVscodeCommand<T>(command, ...args).pipe(
    Effect.catch((err) =>
      showLoggedErrorMessage(`Error executing command ${command}`, err).pipe(
        Effect.as(undefined),
      ),
    ),
  );
}
