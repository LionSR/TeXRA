/** The programs behind a {@link LocalSession}. */
import { Clock, Context, Effect, Schema, type Scope } from 'effect';

import { resumeRun } from '@controllers/session/resumeRun';
import { SessionRequests } from '@controllers/session/SessionRequests';
import { rootRun, type SessionServices } from '@agent/runtime/rootLaunch';
import {
  LaunchKeys,
  RunAdmissionClosed,
  RunLive,
  RunRegistry,
  RunStopped,
} from '@agent/runtime/runRegistry';
import { LaunchRefused, RouteUnavailable } from '@common/errors/agentErrors';
import { logFailure } from '@logger/effectLog';

import { SessionRoots } from '@platform/workspaceRoots';
import {
  AgentConfigSchema,
  describeRejection,
  type RunId,
  generateRunId,
} from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { toErrorMessage } from '@utils/errors/errorMessage';

import { ResumeRefused, RunFailure } from './errors.js';
import { pendingWork } from './pendingWork.js';
import { attachHost } from './requestAnswerer.js';
import { runView, runResult } from './runHandle.js';
import { deleteRuns, sessionReads } from './sessionReads.js';
import type {
  LocalSession,
  PendingWork,
  ResumeInput,
  Run,
  StartInput,
} from './sessions.js';

/** A failure of the launch path: a registry's rejection, and a model that no
 *  route can carry (a missing key, a lapsed sign-in), as a refused launch;
 *  anything else as the run's own. */
const launchFailure = (cause: Error): LaunchRefused | RunFailure => {
  if (cause instanceof LaunchRefused) return cause;
  if (
    cause instanceof RunStopped ||
    cause instanceof RunLive ||
    cause instanceof RunAdmissionClosed
  )
    return new LaunchRefused({ message: cause.message });
  if (cause instanceof RouteUnavailable)
    return new LaunchRefused({ message: cause.message, cause });
  return new RunFailure({ cause, message: toErrorMessage(cause) });
};

/** The run's configuration, or the rejection that stops it before any model
 *  work. */
const acceptInput = Effect.fn('acceptInput')(function* (
  input: StartInput,
): Effect.fn.Return<typeof AgentConfigSchema.Type, LaunchRefused> {
  if ('config' in input) return input.config;
  // What the schema rejects is the caller's input, not a defect.
  return yield* Schema.decodeUnknownEffect(AgentConfigSchema)({
    label: input.label ?? 'agent',
    system: input.system,
    tools: input.tools ?? [],
    instruction: input.instruction,
    model: input.model,
  }).pipe(
    Effect.mapError((cause) => new LaunchRefused({ message: cause.message })),
  );
});

const start = Effect.fn('start')(function* (
  input: StartInput,
): Effect.fn.Return<Run, LaunchRefused | RunFailure, SessionServices> {
  const config = yield* acceptInput(input);
  const runId = input.runId ?? generateRunId();
  // A supplied id already in the session is refused here; one a launch
  // still opens, its activation refuses (`RunLive`).
  if (
    input.runId !== undefined &&
    ((yield* SessionViewAccess).run(runId) !== undefined ||
      (yield* RunRegistry).get(runId) !== undefined)
  )
    return yield* new LaunchRefused({
      message: `Run ${runId} already exists in this session.`,
    });
  // A caller interrupted before the handle comes back gives up only the
  // wait: the run is its own fiber's, and a stop is how it ends.
  return yield* rootRun({
    ...input,
    tools: input.runTools,
    config,
    runId,
  }).pipe(
    Effect.provideService(LaunchKeys, input.apiKeys ?? {}),
    Effect.mapError(launchFailure),
    Effect.flatMap((activation) => runView(runId, activation)),
  );
});

/** What a resume fails with before its run is handed over. */
type ResumeError = ResumeRefused | LaunchRefused | RunFailure;

/**
 * Continue a persisted run of the session. A run already running here answers
 * the handle of the activation it runs.
 */
const resume = Effect.fn('resume')(function* (
  runId: RunId,
  { runTools, interactive, apiKeys }: ResumeInput = {},
): Effect.fn.Return<Run, ResumeError, SessionServices> {
  const resumed = yield* resumeRun(runId, {
    stopAfterCycle: interactive !== true,
    tools: runTools,
  }).pipe(
    Effect.provideService(LaunchKeys, apiKeys ?? {}),
    Effect.mapError(launchFailure),
  );
  if ('failed' in resumed)
    return yield* new ResumeRefused({
      runId,
      reason: resumed.failed,
      message: describeRejection(resumed.failed),
    });
  return yield* runView(runId, resumed.activation);
});

/** Resume what the project left unfinished, then read what is left. A resume
 *  asks each run to stay open, which one launched to run once does not. */
const resumePending = Effect.fn('resumePending')(function* (
  input: Omit<ResumeInput, 'interactive'> = {},
): Effect.fn.Return<PendingWork, never, SessionServices> {
  const { latest } = yield* SessionViewAccess;
  const read = Effect.zipWith(latest, Clock.currentTimeMillis, pendingWork);
  for (const runId of (yield* read).resumable)
    yield* resume(runId, { ...input, interactive: true }).pipe(
      Effect.catch((error: ResumeError) =>
        logFailure('ResumeRun', `Run ${runId} was not resumed`)(error),
      ),
    );
  const { working, nextAt } = yield* read;
  return { working, nextAt };
});

/** Resume, each in the caller's scope and none waited for, the conversations
 *  that go on by themselves later, so their loops here wait for that time. */
const continueWaiting = Effect.fn('continueWaiting')(
  function* (): Effect.fn.Return<void, never, SessionServices | Scope.Scope> {
    const { latest } = yield* SessionViewAccess;
    const now = yield* Clock.currentTimeMillis;
    for (const runId of pendingWork(yield* latest, now).waiting)
      // One model's setup must not delay another conversation's reader.
      yield* resume(runId, { interactive: true }).pipe(
        Effect.catch((error: ResumeError) =>
          logFailure(
            'ResumeRun',
            `Run ${runId} was not continued to wait until it is due. A person can still continue it.`,
          )(error),
        ),
        Effect.forkScoped,
      );
  },
  Effect.forkScoped(),
  Effect.asVoid,
);

/** The session as this package works on it, over the services the session map
 *  built. */
export function sessionOf(
  session: Context.Context<SessionServices | SessionRequests>,
): LocalSession {
  const own = <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provide(program, session);
  return {
    roots: Context.get(session, SessionRoots),
    ...sessionReads(session),
    start: (input) => own(start(input)),
    resume: (runId, input) => own(resume(runId, input)),
    resumePending: (input) => own(resumePending(input)),
    continueWaiting: own(continueWaiting()),
    runResult: (runId, activation) => own(runResult(runId, activation)),
    deleteRuns: (target) => own(deleteRuns(target)),
    request: Context.get(session, SessionRequests)
      .request as LocalSession['request'],
    attach: (host) => own(attachHost(host)),
  };
}
