/**
 * What resuming and forking a run answer, for every host: the GUI windows'
 * run actions, the terminal chat's `/resume`, `/resume all` and `/fork`,
 * and `texra resume` read the session's answers through these, so a
 * rejection is worded and mapped once.
 */
import { Effect } from 'effect';

import {
  type LaunchRefused,
  type OutcomeOf,
  type RunHandle,
  type RunFailure,
  type Session,
} from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';
import {
  describeRefusal,
  Rejected,
  toErrorMessage,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import {
  isRequestRejection,
  type RequestRejection,
} from '@texra/controllers/session/hostCallFailure';

/**
 * The saved setup a relaunch of `runId` continues under (a resume, Run
 * again, a fork's continuation), with the configuration it runs. `null`
 * when the project's store lists no such run, which the caller words, since
 * it knows where it looked; a run listed without a configuration is
 * `Rejected`, and a setup that cannot be read `Unavailable`.
 */
export const readRelaunchSetup = Effect.fn('readRelaunchSetup')(function* (
  session: Session,
  runId: RunId,
) {
  const setup = yield* session.records(runId).readSetup.pipe(
    Effect.mapError(
      (cause) =>
        new Unavailable({
          runId,
          reason: `Its saved setup could not be read: ${toErrorMessage(cause)}`,
        }),
    ),
  );
  if (setup === null) return null;
  const { config } = setup;
  if (config === null)
    return yield* new Rejected({
      reason: describeRefusal({ kind: 'missing', record: 'configuration' }),
    });
  return { ...setup, config };
});

/**
 * Resume `runId` on `session`: the run that continues (the one asked for,
 * or the parent that owns it), or the rejection that says why it does not
 * continue, a missing agent or plugin included. A launch refused with a
 * notice to show (an unknown model) is a `LaunchRefused`, and a run that
 * fails to start a `RunFailure`; neither is a request rejection.
 */
export const resumeRun = (
  session: Session,
  runId: RunId,
): Effect.Effect<RunHandle, RequestRejection | LaunchRefused | RunFailure> =>
  session.resume(runId, { interactive: true }).pipe(
    Effect.catchTags({
      ResumeRefused: ({ reason, message }) =>
        Effect.fail(
          reason.kind === 'missing' && reason.record === 'configuration'
            ? new Rejected({ reason: message })
            : new Unavailable({ runId, reason: message }),
        ),
      ToolsRefused: (rejection) =>
        Effect.fail(new Unavailable({ runId, reason: rejection.message })),
    }),
  );

/** A new task holding `runId`'s conversation up to `at` (its latest finished
 *  point when absent), identified by its id and creation commit. */
export const forkRun = (
  session: Session,
  runId: RunId,
  at?: number,
): Effect.Effect<OutcomeOf<'run.fork'>, RequestRejection> =>
  session
    .request({ kind: 'run.fork', runId, at })
    .pipe(
      Effect.mapError((error): RequestRejection =>
        isRequestRejection(error)
          ? error
          : new Unavailable({ runId, reason: 'The task could not be forked.' }),
      ),
    );
