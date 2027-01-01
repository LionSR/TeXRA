/** The run actions every host binds: launch, resume and Run again…. */

import type {
  LaunchRefused,
  RunHandle,
  RunFailure,
  Session,
  StartInput,
  Notices,
} from '@texra-ai/worldline';
import {
  type ProcessServices,
  presentRunFailure,
} from '@texra-ai/worldline/host';
import { logFailure } from '@texra-ai/worldline/plugins';
import { Effect } from 'effect';

import {
  describeRejection,
  runViewOf,
  runActionRejection,
  type RunAction,
  type RunId,
  Cancelled,
  Rejected,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import {
  readRelaunchSetup,
  resumeRun,
} from '@texra/controllers/session/runActionPolicy';
import type { AgentConfig } from '@texra-ai/worldline/schemas';
import {
  isRequestRejection,
  type RequestRejection,
} from '@texra/controllers/session/hostCallFailure';

const CHANNEL = 'HostRunActions';

interface HostRunActionPorts {
  /** Where a failure before a run opens is presented. */
  readonly present: Notices;
  /** This window's own session, or the background service's. */
  readonly session: Session;
  /** The window's follow-up for a run it started, once started: show the
   *  run once its surfaces hold it. */
  launched(run: RunHandle): Effect.Effect<void>;
}

/** What a host's request handlers do once {@link createHostRunActions} has
 *  bound that host's session and notices. */
export interface HostRunActions {
  /**
   * Start a fresh run of an already decoded configuration
   * (`decodeLaunchConfig`), answering once it is started. A failure before
   * the run opens is logged and presented here, and fails with the launch's
   * own error, which the caller does not present again.
   */
  runValidated(
    config: AgentConfig,
    options?: Pick<StartInput, 'runId' | 'externalAgent'>,
  ): Effect.Effect<RunHandle, LaunchRefused | RunFailure, ProcessServices>;
  resume(runId: RunId): Effect.Effect<void, RequestRejection, ProcessServices>;
  /** The saved setup Run again… opens the launch form on. */
  runAgain(runId: RunId): Effect.Effect<AgentConfig, RequestRejection>;
}

export function createHostRunActions(
  ports: HostRunActionPorts,
): HostRunActions {
  const { session } = ports;
  /** The run's `actions` must still hold `action` as the request is
   *  handled, not only as it was rendered; a run the view no longer holds
   *  is left to the action's own read. A second Resume joins the first in
   *  the session. */
  const requireAction = (runId: RunId, action: RunAction) =>
    Effect.suspend(() => {
      const run = runViewOf(session.view.current().listing, runId);
      return run === undefined || run.actions.includes(action)
        ? Effect.void
        : Effect.fail(
            new Rejected({ reason: runActionRejection(run, action) }),
          );
    });
  /**
   * A launch that fails before its run opens has no row to show it, so it is
   * logged and shown here; a request rejection (a resume the run does not
   * take) is the surface's to word, so it passes through.
   */
  const launch = <E>(start: Effect.Effect<RunHandle, E, ProcessServices>) =>
    start.pipe(
      Effect.tapError((error) =>
        isRequestRejection(error)
          ? Effect.void
          : logFailure(
              CHANNEL,
              'A run did not start',
            )(error).pipe(
              Effect.andThen(presentRunFailure(ports.present, error)),
            ),
      ),
      Effect.tap(ports.launched),
    );

  return {
    /** A launch that fails is told by {@link launch}, so the request
     *  answers `Cancelled`. */
    resume: Effect.fn('HostRunActions.resume')(function* (runId) {
      yield* requireAction(runId, 'resume');
      yield* launch(resumeRun(session, runId)).pipe(
        Effect.catchTag(['RunFailure', 'LaunchRefused'], () =>
          Effect.fail(new Cancelled()),
        ),
      );
    }),
    runAgain: Effect.fn('HostRunActions.runAgain')(function* (runId) {
      yield* requireAction(runId, 'runAgain');
      const setup = yield* readRelaunchSetup(session, runId);
      if (setup === null)
        return yield* new Unavailable({
          reason: describeRejection({ kind: 'missing', record: 'run' }),
        });
      return setup.config;
    }),
    runValidated: (config, options) =>
      launch(session.start({ config, ...options, interactive: true })),
  };
}
