/**
 * The sessions of `@texra-ai/worldline` and the runs on them.
 *
 * `Sessions` opens, lists and closes through the process's one session map
 * (`sessionLayer.ts`), so a root opened here is the same session every host
 * opens (one session per workspace storage root, never a second registry).
 * A {@link Session} is a value, not a tag — there are N of them, one per
 * root — and a pure function of the session's services the map built: it
 * stores nothing the map already holds.
 *
 * What a session is opened with is decided here: its store (memory, or the
 * root's SQLite store that every host keeps). Who answers its runs'
 * requests is the host attached to it (`requestAnswerer.ts`). `start` and
 * `resume` hand the run to its registry and give back a view of the
 * activation they opened (`runHandle.ts`).
 */
import { Context, Effect, Schema, type Scope } from 'effect';

// Each runtime value comes from the module that defines it.
import type { ProjectView } from '@controllers/session/readSessionView';
import {
  builtSessions,
  closeAllSessions,
  closeSession,
  listSessions,
  openSession,
  SessionMap,
} from '@controllers/session/sessionLayer';
import { resumeRun } from '@agent/runtime/resumeRun';
import { Interactions } from '@agent/runtime/HostInteractions';
import { SessionRequests } from '@agent/runtime/requests';
import { rootRun, type SessionServices } from '@agent/runtime/rootLaunch';
import {
  LaunchKeys,
  RunRegistry,
  RunStopped,
} from '@agent/runtime/runRegistry';
import type { OpenOptions } from '@agent/runtime/SessionHandle';
import type { ITool } from '@tools/core/ToolTypes';
import { ToolCatalogOwner } from '@tools/liveTools';
import { LaunchRefused } from '@common/errors/agentErrors';
import { asksApproval } from '@agent/runtime/agentToolResolution';

// The composition root supplies its existing scoped services privately;
// public Session capabilities carry no process implementation types.
import { SessionRoots } from '@platform/rootedFs';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  AgentConfigSchema,
  describeRefusal,
  type RunId,
  generateRunId,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { SessionView } from '@shared/session/sessionView';
import { SessionViewAccess } from '@shared/session/runHistory';
import { toErrorMessage } from '@utils/errors/errorMessage';

import {
  ResumeRefused,
  RunFailure,
  ToolsRefused,
  type LaunchError,
} from './errors.js';
import { attachHost } from './requestAnswerer.js';
import { runView } from './runHandle.js';
import { sessionReads } from './sessionReads.js';
import type { Sessions } from './processLayer.js';
import type { ResumeInput, Run, LocalSession, StartInput } from './sessions.js';

/** A failure of the launch path, as the run's own. */
const runFailure = (cause: unknown): RunFailure =>
  new RunFailure({ cause, message: toErrorMessage(cause) });

/** A failure of the launch path: a refused launch as itself, one a stop
 *  cut before it started as a refusal, anything else as the run's own. */
const launchFailure = (cause: Error): LaunchRefused | RunFailure => {
  if (cause instanceof LaunchRefused) return cause;
  if (cause instanceof RunStopped)
    return new LaunchRefused({ message: cause.message });
  return runFailure(cause);
};

/** An input its schema rejects, refused as the caller's. */
const inputRefused = (cause: Schema.SchemaError): LaunchRefused =>
  new LaunchRefused({ message: cause.message });

/**
 * The refusal the package states from the caller's own input, before
 * anything of the process is touched: on a session nobody answers, a tool
 * that requires approval cannot run whatever the agent turns out to be.
 * {@link acceptInput} states it first, before the input's schema.
 */
function acceptTools(
  tools: readonly ITool[],
  session: Context.Context<SessionServices>,
): Effect.Effect<void, ToolsRefused> {
  const needApproval = tools
    .filter(asksApproval)
    .map((tool) => tool.definition.name);
  return needApproval.length > 0 &&
    Context.get(session, Interactions).approvalPromptsUnavailable
    ? Effect.fail(
        new ToolsRefused({
          tools: needApproval,
          message: `A session no host can answer cannot run approval-requiring tools: ${needApproval.join(', ')}`,
        }),
      )
    : Effect.void;
}

/** The run's configuration, or the refusal that stops it before any model
 *  work. A host's whole configuration is the config; otherwise the system
 *  text, tools and instruction the start names are recorded on a config
 *  its schema validates. */
const acceptInput = Effect.fn('acceptInput')(function* (
  input: StartInput,
  session: Context.Context<SessionServices>,
): Effect.fn.Return<typeof AgentConfigSchema.Type, LaunchError> {
  yield* acceptTools(input.runTools ?? [], session);
  if ('config' in input) return input.config;
  // The schema is the launch's last refusal, and it is a refusal rather
  // than a defect: an input this surface will not accept is the caller's.
  return yield* Schema.decodeUnknownEffect(AgentConfigSchema)({
    label: input.label ?? 'agent',
    system: input.system,
    tools: input.tools ?? [],
    instruction: input.instruction,
    model: input.model,
  }).pipe(Effect.mapError(inputRefused));
});

/** Start one run on `session`: a root launch, with the run id minted here
 *  when the input names none. */
const start = Effect.fn('start')(function* (
  session: Context.Context<SessionServices>,
  input: StartInput,
): Effect.fn.Return<Run, LaunchError | RunFailure> {
  const config = yield* acceptInput(input, session);
  const runId = input.runId ?? generateRunId();
  // A supplied id already in the session is refused here; one a launch
  // still opens, its activation refuses (`RunLive`).
  if (
    input.runId !== undefined &&
    (Context.get(session, SessionViewAccess).current().runs.has(runId) ||
      Context.get(session, RunRegistry).get(runId) !== undefined)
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
    Effect.provide(session),
    Effect.provideService(LaunchKeys, input.apiKeys ?? {}),
    Effect.mapError(launchFailure),
    Effect.map((activation) => runView(session, runId, activation)),
  );
});

/** What a resume fails with before its run is handed over. */
type ResumeError = ResumeRefused | LaunchError | RunFailure;

/**
 * Continue a persisted run of `session` through the one resume path every
 * host takes (`resumeRun`), with the caller's custom tools. A child an open
 * call of its parent owns, as its records say in its own resume job, is not
 * resumed here: its parent is, whose handle names the child it was asked
 * for. One whose edge is cut resumes itself. A run
 * already running here answers the handle of the activation it runs. A
 * refusal arrives before the run is activated, so it fails this, naming the
 * run refused.
 */
function resume(
  session: Context.Context<SessionServices>,
  runId: RunId,
  input: ResumeInput = {},
  redirectedFrom?: RunId,
): Effect.Effect<Run, ResumeError> {
  const { runTools, interactive, apiKeys } = input;
  return Effect.gen(function* () {
    yield* acceptTools(runTools ?? [], session);
    const resumed = yield* resumeRun(runId, {
      stopAfterCycle: interactive !== true,
      tools: runTools,
    }).pipe(
      Effect.provide(session),
      Effect.provideService(LaunchKeys, apiKeys ?? {}),
      Effect.mapError(launchFailure),
    );
    if ('ownedBy' in resumed)
      return yield* resume(
        session,
        resumed.ownedBy,
        input,
        redirectedFrom ?? runId,
      );
    if ('failed' in resumed)
      return yield* new ResumeRefused({
        runId,
        reason: resumed.failed,
        message: describeRefusal(resumed.failed),
      });
    return runView(session, runId, resumed.activation, redirectedFrom);
  });
}

/** The session as this package works on it: a pure function of the
 *  session's services the session map built, holding nothing the map
 *  already holds. */
export function sessionOf(
  session: Context.Context<SessionServices>,
): LocalSession {
  const requests = Context.get(session, SessionRequests);
  return {
    roots: Context.get(session, SessionRoots),
    ...sessionReads(session),
    start: (input) => start(session, input),
    resume: (runId, input) => resume(session, runId, input),
    run: (runId, activation) => runView(session, runId, activation),
    request: (req) => requests.request(req).pipe(Effect.provide(session)),
    attach: (host) => attachHost(session, host),
  };
}

/**
 * The package's sessions over the process's session map, for the scope
 * that builds them, whose release closes every session still open, the
 * plugins drained first (`closeAllSessions`). `projects` reads the process's
 * projects, each held session answering from its live view.
 */
export const makeSessions = Effect.fn('makeSessions')(function* (
  projects: (
    held: (storage: string) => SessionView | undefined,
  ) => Effect.Effect<readonly ProjectView[], DatabaseReadFailed>,
): Effect.fn.Return<
  Context.Service.Shape<typeof Sessions>,
  never,
  SessionMap | ToolCatalogOwner | Scope.Scope
> {
  const services = Context.pick(
    SessionMap,
    ToolCatalogOwner,
  )(yield* Effect.context<SessionMap | ToolCatalogOwner>());
  const withMap = <A, E>(
    effect: Effect.Effect<A, E, SessionMap | ToolCatalogOwner>,
  ): Effect.Effect<A, E> => Effect.provide(effect, services);
  const closeAll = withMap(closeAllSessions);
  yield* Effect.addFinalizer(() => Effect.asVoid(closeAll));
  return {
    // An open asking for the other store than the session's is refused.
    // Until a host that can prompt attaches, nobody here can answer: the
    // session's policy denies every request its runs raise and offers them
    // no approval-gated tool.
    open: (roots: WorkspaceRoots, options: OpenOptions = {}) =>
      Effect.map(withMap(openSession({ ...options, roots })), sessionOf),
    close: (roots: WorkspaceRoots) => withMap(closeSession(roots.storage)),
    closeAll,
    list: Effect.map(withMap(builtSessions), (sessions) =>
      sessions.map(sessionOf),
    ),
    projects: Effect.flatMap(withMap(listSessions), (sessions) => {
      const held = new Map(
        sessions.map(
          (session) =>
            [
              Context.get(session, SessionRoots).storage,
              Context.get(session, SessionViewAccess).current,
            ] as const,
        ),
      );
      return projects((storage) => held.get(storage)?.());
    }),
  };
});
