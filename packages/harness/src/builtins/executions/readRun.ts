/** Resolving a run id a tool call names, for every action that takes one. */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { openProject, projectOfRun } from '@agent/runtime/peerSessions';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { ToolError, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { runViewOf } from '@shared/session/sessionView';

/** The one rejection of a run id no run answers to. */
export const runNotFound = (runId: RunId) =>
  new ToolError(
    `Run not found: ${runId}. List the project's runs to choose one.`,
  );

/**
 * The run and its status as of this call. No path needs its transcript
 * to resolve a target.
 * A run the view does not hold is rejected, as not found unless it was
 * launched here and has not opened yet (it is born with its opening, so it
 * has no rows, but it is no unknown run).
 */
export const readRun = Effect.fn('ExecutionsTool.readRun')(function* (
  runId: RunId,
) {
  const views = yield* SessionViewAccess;
  const view = yield* views.latest;
  const run = runViewOf(view, runId);
  if (run) return { view, run, facts: views.record(runId) ?? null };
  if ((yield* RunRegistry).get(runId) !== undefined) {
    return yield* new ToolError(
      `Run '${runId}' has not started yet; retry in a moment.`,
    );
  }
  return yield* runNotFound(runId);
});

/** {@link readRun} for a run a message may go to: one of this project, or
 *  of another open one, whose name is then `project`. */
export const readRecipient = Effect.fn('ExecutionsTool.readRecipient')(
  function* (runId: RunId) {
    const project = yield* projectOfRun(runId);
    const target = yield* project === undefined
      ? readRun(runId)
      : Effect.provide(readRun(runId), yield* openProject(project));
    return { ...target, project };
  },
);
