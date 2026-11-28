import { Effect } from 'effect';
import { render } from 'ink';

import { tuiOutputStreamForColor } from './noColorOutput';

interface CliPromptOptions {
  /** Real runs Ink mounts onto. They are passed in rather than read here so
   *  the choice of stream stays in the caller, at the CLI boundary. */
  readonly stdout: NodeJS.WriteStream;
  readonly stderr: NodeJS.WriteStream;
  readonly colorEnabled?: boolean;
}

/**
 * Mount a one-shot Ink prompt in the alternate screen, wait for it to exit via
 * `useApp().exit(value)`, and produce that value (or `undefined` when exited
 * bare or cancelled). Ink restores the primary screen and scrollback on exit;
 * the mount is scoped, so an interrupted fiber unmounts cleanly too.
 */
export function renderCliPrompt<T = void>(
  element: React.JSX.Element,
  options: CliPromptOptions,
): Effect.Effect<T | undefined> {
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      render(element, {
        stdout: tuiOutputStreamForColor(
          options.stdout,
          options.colorEnabled ?? true,
        ),
        stderr: options.stderr,
        stdin: process.stdin,
        alternateScreen: true,
      }),
    ),
    (instance) =>
      Effect.promise(() => instance.waitUntilExit()).pipe(
        Effect.map((value) => value as T | undefined),
      ),
    (instance) =>
      Effect.sync(() => {
        // A no-op once the prompt exited on its own; it matters on the
        // interrupted path, where Ink still owns the alternate screen.
        instance.unmount();
      }),
  );
}
