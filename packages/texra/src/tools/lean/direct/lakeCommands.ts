/**
 * Subprocess wrappers for the `lake` commands invoked by `lean_project`.
 *
 * The pool runs the real `lake` binary itself, serialized per workspace on
 * an in-process lane so two agents in the same TeXRA instance can't fire two
 * concurrent `lake build` invocations against the same `.lake/build`.
 */

import * as path from 'node:path';
import { type PerKeyLane, withPerKeyLane } from '@texra-ai/worldline/plugins';

import { Effect } from 'effect';

import { executeCommand } from '@texra-ai/worldline/node';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const LAKE_RUN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * One exclusive lane per workspace root. `withPerKeyLane` owns the entries:
 * it drops a root's lane once the last invocation holding or waiting on it
 * finishes, so the map does not grow with every root visited.
 */
const workspaceLanes = new Map<string, PerKeyLane>();

interface LakeCommandResult {
  /** lake exited with code 0. */
  success: boolean;
  stdout: string;
  stderr: string;
}

interface LakeCommandOptions {
  workspaceRoot: string;
  args: readonly string[];
}

/**
 * Run a `lake` subcommand against a workspace root, one at a time per
 * workspace. Returns a result instead of failing on non-zero exit so callers
 * can decide how to format failures.
 */
export const runLakeCommand = (
  options: LakeCommandOptions,
): Effect.Effect<LakeCommandResult, never, ChildProcessSpawner> =>
  // `path.resolve` stays inside the suspend: a relative `workspaceRoot`
  // resolves against the process cwd at run time.
  Effect.suspend(() =>
    executeLake(options).pipe(
      withPerKeyLane(workspaceLanes, path.resolve(options.workspaceRoot)),
    ),
  );

function executeLake(
  options: LakeCommandOptions,
): Effect.Effect<LakeCommandResult, never, ChildProcessSpawner> {
  // The output is returned whole: only a failed command's is read, as the
  // tool's error, and the tool result's own cut bounds what the model sees.
  //
  // The child is owned across interruption rather than abandoned. An
  // interrupt (a sibling root's `lease` failing under the unbounded
  // `Effect.forEach` in `leanServerPool.runLake`, or runtime disposal) must
  // not release this workspace's permit while `lake` is still writing
  // `.lake/build`: the next `build`/`clean` would then run concurrently with
  // an orphan, which is exactly what this module's lock exists to prevent.
  // `executeCommand` scopes the child inside this call, and that scope's
  // release terminates it and awaits its exit, so the lane is handed to the
  // next waiter only after the process is gone.
  return executeCommand(['lake', ...options.args], {
    cwd: options.workspaceRoot,
    timeout: LAKE_RUN_TIMEOUT_MS,
    quiet: true,
  }).pipe(
    Effect.map(({ success, stdout, stderr, end }) => ({
      success,
      // executeCommand trims both ends of each stream, so leading
      // whitespace on lake's first line is not kept.
      stdout,
      // A non-zero exit that printed nothing still tells the agent why the
      // command failed.
      stderr:
        stderr ||
        (end._tag === 'Exited' && end.code !== 0 && !stdout
          ? `lake exited with code ${end.code}: lake ${options.args.join(' ')}`
          : ''),
    })),
  );
}
