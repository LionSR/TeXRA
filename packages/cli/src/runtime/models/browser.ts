import { Effect } from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { isWsl } from '@texra-ai/worldline/node';
import { externalOpenFailed, type HostFailed } from '@texra/hosts/uiHosts';

/** The OS's URL launcher. WSL usually has no `xdg-open`, and the browser the
 *  person uses is the Windows one, which interop's launcher opens. Never
 *  `cmd /c start`: it would read percent-encoded URLs as environment-variable
 *  expansions. */
function browserLaunch(url: string): readonly [string, ...string[]] {
  const windows = ['url.dll,FileProtocolHandler', url];
  switch (process.platform) {
    case 'darwin':
      return ['open', url];
    case 'win32':
      return ['rundll32', ...windows];
    default:
      return process.platform === 'linux' && isWsl
        ? ['rundll32.exe', ...windows]
        : ['xdg-open', url];
  }
}

/**
 * Hand one URL to the OS browser, or fail with what the launch faulted with.
 *
 * The launcher stays in our process group: in its own group, the scope's
 * release after `xdg-open` exits 0 would signal that group, which can hold
 * the browser it just forked.
 */
export const launchBrowser = Effect.fn('launchBrowser')(function* (
  url: string,
): Effect.fn.Return<void, HostFailed, ChildProcessSpawner> {
  const [command, ...args] = browserLaunch(url);
  // Worded from the fault alone, never the `PlatformError` itself: its message
  // embeds the argv, which is the URL, and a sign-in link can carry a code.
  const failed = (what: string, fault: object) =>
    externalOpenFailed(url, command, `${command} ${what}`, {
      command,
      ...fault,
    });
  const spawner = yield* ChildProcessSpawner;
  const exitCode = yield* spawner
    .exitCode(
      ChildProcess.make(command, args, {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
        detached: false,
      }),
    )
    .pipe(
      Effect.mapError(({ reason: { _tag: start } }) =>
        failed(`could not start (${start})`, { start }),
      ),
    );
  if (exitCode !== 0)
    return yield* failed(`exited with code ${exitCode}`, { exitCode });
});
