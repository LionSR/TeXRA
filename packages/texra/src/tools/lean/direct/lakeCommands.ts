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

import { executeCommand, type ExecResult } from '@texra-ai/worldline/node';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const LAKE_RUN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * One exclusive lane per workspace root. `withPerKeyLane` owns the entries:
 * it drops a root's lane once the last invocation holding or waiting on it
 * finishes, so the map does not grow with every root visited.
 */
const workspaceLanes = new Map<string, PerKeyLane>();

/**
 * Run a `lake` subcommand against a workspace root, one at a time per
 * workspace. Returns a result instead of failing on non-zero exit so callers
 * can decide how to format failures.
 *
 * The output is returned whole: only a failed command's is read, as the
 * tool's error, and the tool result's own cut bounds what the model sees.
 *
 * On interruption, `executeCommand` terminates the child and awaits its
 * exit before releasing the lane. Otherwise the next build or clean could
 * run while the old process still writes to `.lake/build`.
 */
export const runLakeCommand = (
  workspaceRoot: string,
  args: readonly string[],
): Effect.Effect<ExecResult, never, ChildProcessSpawner> =>
  // `path.resolve` stays inside the suspend: a relative `workspaceRoot`
  // resolves against the process cwd at run time.
  Effect.suspend(() =>
    executeCommand(['lake', ...args], {
      cwd: workspaceRoot,
      timeout: LAKE_RUN_TIMEOUT_MS,
      quiet: true,
    }).pipe(withPerKeyLane(workspaceLanes, path.resolve(workspaceRoot))),
  );
