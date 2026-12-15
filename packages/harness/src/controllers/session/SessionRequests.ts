/**
 * Handle a surface's request once, with an `Outcome` or request error.
 * Check sequence rows and ownership first; `submitFollowUp` checks messages.
 */
import { Context, Effect, FileSystem, Path } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { selectModel } from '@texra-ai/llm';

import { submitFollowUp } from '@agent/followUp/ToolUseFollowUp';
import { humanGrant } from '@agent/runtime/runGrants';
import { forkRun } from '@agent/runtime/forkRun';
import { continuationOf } from '@agent/storage/continuation';
import { agentConfigOf } from '@agent/storage/runOwnership';
import { attachedMedia } from '@agent/runtime/run/mediaInput';
import { RunLive, RunRegistry } from '@agent/runtime/runRegistry';
import type { SessionRequestsShape } from '@agent/runtime/SessionHandle';
import { sessionServices } from '@agent/runtime/ToolServices';
import { GlobalValues } from '@platform/processRuntime';
import { SessionRoots } from '@platform/rootedFs';
import {
  APPROVAL_BYPASS_KINDS,
  type ApprovalGrants,
} from '@shared/approvalBypassKind';
import {
  answerMismatch,
  type RunAction,
  type RunId,
  runNoun,
} from '@shared/schemas';
import type {
  AggregateState,
  Database,
  DatabaseReadFailed,
} from '@shared/session/database';
import type { LogWriteError } from '@shared/session/sessionLog';
import {
  Rejected,
  Unavailable,
  type Outcome,
  type RequestError,
  type RuntimeCommand,
} from '@shared/session/runtimeRequest';
import type { SessionEventsShape } from '@shared/session/sessionEvents';
import type { SessionView } from '@shared/session/sessionView';
import {
  Approvals,
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { runActionRefusal } from '@shared/session/runActions';
import { descriptionRow } from '@shared/session/runFacts';
import { HostSkillSources, skillActivationText } from '@skills/runtimeSkills';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { deleteAcceptedRun } from './deletionCleanup';

const done: Outcome = Object.freeze({ kind: 'done' } as const);
type RequestServices = GlobalValues | FileSystem.FileSystem | Path.Path;
type SessionServices = Effect.Services<typeof sessionServices>;
/** What a handler reads of `services`; never the whole captured context. */
const servicesOf = Context.pick(GlobalValues, FileSystem.FileSystem, Path.Path);
/** What a follow-up's media read takes of `services`. */
const mediaReadOf = Context.pick(FileSystem.FileSystem, ChildProcessSpawner);
/** What rendering a message's activated skills takes of `services`: the
 *  skill sources the process discovers. */
const skillReadOf = Context.pick(FileSystem.FileSystem, HostSkillSources);

/** The log's existence read, and removal through the session's publisher. */
type SessionRequestLog = Pick<
  Context.Service.Shape<typeof Database>,
  'aggregateState'
> &
  Pick<SessionEventsShape, 'removeRun'>;

/** What the session layer builds a session's requests over. */
interface SessionRequestsInit {
  /** The root's log: acceptance reads and removal. */
  readonly log: SessionRequestLog;
  readonly plugins: ToolTable;
  readonly services: Context.Context<RequestServices | ChildProcessSpawner>;
}

/** What the request names the run by (`runNoun`), from the session's view. */
const nounOf = (runId: RunId) =>
  SessionViewAccess.useSync((view) => runNoun(view.run(runId)));

/** How a session write the request made fails it: an `Unavailable` that
 *  says what was not written (`unwritten`) and why, a closed run's included. */
const writeRejection =
  (runId: RunId, unwritten: string) =>
  (cause: Error): RequestError =>
    new Unavailable({ runId, reason: `${unwritten}: ${cause.message}` });

type PolicyChange = Extract<RuntimeCommand, { kind: 'policy.set' }>['change'];

/** Whether `change` only narrows a run (a bypass off, a lower limit): open
 *  on any run, live or not, where a widening needs a working run's `grant`. */
const narrows = (change: PolicyChange): boolean =>
  change.field === 'limit' || !change.enabled;

/** The edit a policy change makes to a run's grants: a limit only lowers;
 *  the delegated-work grant covers the command and edit grants too. */
const policyEdit = (
  change: PolicyChange,
): ((grants: ApprovalGrants) => ApprovalGrants) =>
  change.field === 'limit'
    ? (grants) => ({ ...grants, limit: change.limit })
    : humanGrant(
        change.bypass === 'superYolo' ? APPROVAL_BYPASS_KINDS : [change.bypass],
        change.enabled,
      );

/**
 * Apply a grant change (a bypass, or a lower limit) once its `approval.policy`
 * row is durable. Turning a bypass on then approves what else waits behind
 * it (`SessionApprovals.change`).
 */
const setPolicy = (
  change: PolicyChange,
  /** A request of the run the grant leaves to its own decision. */
  except?: string,
): Effect.Effect<void, RequestError, Approvals> =>
  Approvals.use((approvals) =>
    approvals.change(change.runId, policyEdit(change), except),
  ).pipe(
    Effect.mapError(
      writeRejection(change.runId, 'The approval change could not be saved'),
    ),
  );

/** The run action a request performs, where the run's `actions` gates it. */
const GATED_ACTIONS: Partial<Record<RuntimeCommand['kind'], RunAction>> = {
  'run.delete': 'delete',
  'run.compact': 'compact',
  'run.rename': 'rename',
  'policy.set': 'grant',
};

/** The run action `req` performs where the run's `actions` gate it:
 *  a narrowing policy change is open on any run, a decision with a grant
 *  is a grant. */
const gateOf = (
  req: Exclude<RuntimeCommand, { kind: 'run.stop' | `followUp.${string}` }>,
): RunAction | undefined => {
  if (req.kind === 'policy.set' && narrows(req.change)) return undefined;
  if (req.kind === 'request.decide' && req.grant != null) return 'grant';
  return GATED_ACTIONS[req.kind];
};

/** The run's stored aggregate state; `undefined` while it has no rows. */
const storedState = (
  deps: SessionRequestsInit,
  runId: RunId,
): Effect.Effect<AggregateState | undefined> =>
  deps.log.aggregateState([runId]).pipe(
    Effect.orDie,
    Effect.map((rows) => rows[0]),
  );

const noLongerOpen = (runId: RunId) =>
  Effect.flatMap(nounOf(runId), (noun) =>
    Effect.fail(
      new Unavailable({ runId, reason: `The ${noun} is no longer open.` }),
    ),
  );

/** Accept on current sequence rows: the run exists and is open. */
const accept = (
  deps: SessionRequestsInit,
  runId: RunId,
): Effect.Effect<AggregateState, RequestError, SessionViewAccess> =>
  Effect.flatMap(storedState(deps, runId), (state) =>
    !state || state.closed ? noLongerOpen(runId) : Effect.succeed(state),
  );

/** The user's title: the run's `run.description` row. */
const rename = (
  req: Extract<RuntimeCommand, { kind: 'run.rename' }>,
): Effect.Effect<Outcome, RequestError, SessionLog> =>
  SessionLog.use((log) =>
    log.transact([descriptionRow(req.runId, req.title, 'user')]),
  ).pipe(
    Effect.mapError(writeRejection(req.runId, 'The title could not be saved')),
    Effect.as(done),
  );

/**
 * Answer a request waiting here, refused before its grant when the request
 * does not take the answer. A decision that comes with a grant records the
 * grant first, which answers the run's other waiting requests it covers,
 * then gives this one its own decision. A request lives only while the
 * call that asked waits in this process: one of a run not running here
 * has nothing to answer, and its call asks again if the run runs again.
 */
const decideSurfaceRequest = Effect.fn('SessionRequests.decide')(function* (
  req: Extract<RuntimeCommand, { kind: 'request.decide' }>,
  runs: RunRegistry['Service'],
): Effect.fn.Return<Outcome, RequestError, Approvals | SessionViewAccess> {
  const { runId, requestId, decision, grant } = req;
  const approvals = yield* Approvals;
  const waiting = approvals.waiting(runId, requestId);
  if (waiting === undefined) return yield* notWaiting(runId, runs);
  const reason = answerMismatch(waiting.request, decision, grant);
  if (reason) return yield* new Rejected({ reason });
  if (grant != null)
    yield* setPolicy(
      { field: 'bypass', runId, bypass: grant, enabled: true },
      requestId,
    );
  if (!approvals.answer(runId, requestId, decision))
    return yield* notWaiting(runId, runs);
  return done;
});

/**
 * A `/compact` or a model switch. A run whose loop runs here holds it in
 * memory until the loop takes it, as Codex does: a `/compact` at its next
 * request, waking a loop that waits for input; a switch, which it refuses
 * at once for a model it cannot take, at its next model call or at once
 * while it waits. A process that exits first drops it. A run nobody runs
 * here has no loop to compact, and its model is its newest `run.config`,
 * which a switch writes and its next resume binds.
 */
const control = Effect.fn('SessionRequests.control')(function* (
  req: Extract<RuntimeCommand, { kind: `run.${'compact' | 'model'}` }>,
  runs: RunRegistry['Service'],
): Effect.fn.Return<
  Outcome,
  RequestError,
  RunHistory | SessionLog | SessionViewAccess
> {
  const { runId } = req;
  const noun = yield* nounOf(runId);
  const unavailable = (reason: string) => new Unavailable({ runId, reason });
  const failed = Effect.mapError((error: Error) => unavailable(error.message));
  const controls = runs.get(runId)?.controls;
  if (req.kind === 'run.compact') {
    if (controls === undefined)
      return yield* unavailable(`This ${noun} has no conversation to compact.`);
    controls.compact();
    return done;
  }
  const { model } = req;
  if (controls !== undefined) {
    const refused = yield* controls
      .modelSwitchDisabledReason(model)
      .pipe(failed);
    if (refused !== undefined) return yield* unavailable(refused);
    controls.switchModel(model);
    return done;
  }
  if (selectModel(model) === undefined)
    return yield* unavailable(`Model ${model} is not registered`);
  // Its `run.config` as a run of its own writes it, through the run's cell,
  // while no launch here can open the run. A process has no model to switch,
  // and a run that does not continue (`continuationOf`: an ended program, a
  // run with no configuration) none that a resume would bind.
  const switched = Effect.gen(function* () {
    const facts = yield* (yield* SessionLog).facts(runId);
    const config = agentConfigOf(facts);
    if (config === null || continuationOf(facts).kind !== 'checkpoint')
      return yield* unavailable(`This ${noun} runs no model to switch.`);
    if (config.model === model) return;
    const cell = yield* (yield* RunHistory).open(runId);
    yield* cell.append([
      { type: 'run.config', aggregateId: runId, config: { ...config, model } },
    ]);
  });
  return yield* runs.withInactiveRun(runId, switched).pipe(
    Effect.mapError((error) =>
      error instanceof Unavailable
        ? error
        : unavailable(
            error instanceof RunLive
              ? `This ${noun} is starting or has work running under it; switch its model once it waits.`
              : `The model switch could not be saved: ${error.message}`,
          ),
    ),
    Effect.as(done),
  );
});

const handle = (
  deps: SessionRequestsInit,
  req: Exclude<RuntimeCommand, { kind: 'run.stop' | `followUp.${string}` }>,
  accepted: AggregateState,
  runs: RunRegistry['Service'],
): Effect.Effect<Outcome, RequestError, RequestServices | SessionServices> => {
  switch (req.kind) {
    case 'run.delete':
      return deleteAcceptedRun(deps.log, req.runId, accepted, runs);
    case 'run.compact':
    case 'run.model':
      return control(req, runs);
    case 'run.rename':
      return rename(req);
    case 'run.fork':
      return forkRun({ id: req.runId, uid: accepted.uid }, req.at ?? null).pipe(
        Effect.provideService(ToolRegistry, deps.plugins),
        Effect.catchIf((e) => !(e instanceof Rejected), Effect.die),
        Effect.map((runId): Outcome => ({ kind: 'forked', runId })),
      );
    case 'request.decide':
      return decideSurfaceRequest(req, runs);
    case 'request.preview':
      return Approvals.useSync((approvals): Outcome => ({
        kind: 'preview',
        preview: approvals.waiting(req.runId, req.requestId)?.preview ?? null,
      }));
    case 'policy.set':
      return Effect.as(setPolicy(req.change), done);
  }
};

/** The session's requests: the handler that accepts on the log's sequence
 *  table, and a run's questions to a person. One value per session. */
export function sessionRequests(
  deps: SessionRequestsInit,
): SessionRequestsShape {
  const request = Effect.fn('SessionRequests.request')(function* (
    req: RuntimeCommand,
    listed?: SessionView,
  ) {
    // A message skips `accept`: `submitFollowUp` refuses on the run's rows
    // and keeps its run's sends in order, its media read included.
    if (req.kind === 'followUp.send') {
      const roots = yield* SessionRoots;
      const skills = req.skills ?? [];
      // The skills the user activated lead the text the run reads, read with
      // the media in the run's send lane; the transcript shows what was
      // typed.
      const skillText =
        skills.length === 0
          ? Effect.succeed({})
          : skillActivationText(roots, skills, req.text).pipe(
              Effect.provideContext(skillReadOf(deps.services)),
              Effect.catchTag('StateReadFailed', (error) =>
                Effect.fail(
                  new Unavailable({
                    runId: req.runId,
                    reason: `The activated skills could not be read: ${error.message}`,
                  }),
                ),
              ),
              Effect.map((text) => ({
                text,
                displayText: req.text,
              })),
            );
      const prepare = Effect.all([
        Effect.provideContext(
          attachedMedia(req.media ?? [], roots),
          mediaReadOf(deps.services),
        ),
        skillText,
      ]).pipe(Effect.map(([media, text]) => ({ ...media, ...text })));
      const result = yield* submitFollowUp(
        req.runId,
        {
          text: req.text,
          from: { kind: 'user' },
        },
        {
          hold: req.holdUntil,
          prepare,
          apiKeys: req.apiKeys,
          ...(skills.length > 0 && { skills }),
        },
      ).pipe(
        // The rejections a send states: its own, and a skill read that failed.
        Effect.catchIf(
          (e): e is DatabaseReadFailed | LogWriteError =>
            !(e instanceof Rejected) && !(e instanceof Unavailable),
          Effect.die,
        ),
      );
      if (result.status === 'failed')
        return yield* new Unavailable({
          runId: req.runId,
          reason: result.message,
        });
      return { kind: 'followUp' as const, ...result };
    }
    const runs = yield* RunRegistry;
    if (req.kind === 'run.stop') {
      // Refused for a closed run no fiber here drives. An id with no rows
      // yet is a launch its caller minted and has not registered: the
      // registry keeps the stop for its start.
      if (runs.get(req.runId) === undefined) {
        const state = yield* storedState(deps, req.runId);
        if (state?.closed) return yield* noLongerOpen(req.runId);
      }
      return yield* runs.stop(req.runId, req.reason).pipe(
        // An unread setting or a refused row: the run is still in flight.
        Effect.catch((error) =>
          Effect.flatMap(nounOf(req.runId), (noun) =>
            Effect.fail(
              new Unavailable({
                runId: req.runId,
                reason: `The ${noun} could not be stopped: ${toErrorMessage(error)}`,
              }),
            ),
          ),
        ),
        Effect.as(done),
        Effect.uninterruptible,
      );
    }
    const runId = req.kind === 'policy.set' ? req.change.runId : req.runId;
    const gate = gateOf(req);
    if (gate !== undefined) {
      // The session's view as the log holds it at this call: the current
      // view trails the log, and a window fed by the log can ask before
      // the view has applied the row. The gate reads the run's rows too,
      // where a damaged one strands the run (`runActions`).
      const view = listed ?? (yield* (yield* SessionViewAccess).read([runId]));
      // A run the view does not hold is left to `accept`.
      const run = view.runs.get(runId);
      if (run !== undefined && !run.actions.includes(gate))
        return yield* new Rejected({ reason: runActionRefusal(run, gate) });
    }
    const accepted = yield* accept(deps, runId);
    return yield* handle(deps, req, accepted, runs).pipe(
      Effect.provideContext(
        Context.merge(servicesOf(deps.services), yield* sessionServices),
      ),
    );
  });

  // cast: each case of `handle` answers with its own kind's outcome.
  const perKind = request as SessionRequestsShape['request'];
  return { request: perKind };
}

/** A decision for a request that does not wait here: answered already,
 *  never asked, or of a run not running here, which has nothing to
 *  answer. */
const notWaiting = (runId: RunId, runs: RunRegistry['Service']) =>
  runs.get(runId) === undefined
    ? Effect.flatMap(nounOf(runId), (noun) =>
        Effect.fail(
          new Unavailable({
            runId,
            reason: `The ${noun} is not running, so no request of it waits for an answer; a call that was waiting asks again if it runs again.`,
          }),
        ),
      )
    : Effect.fail(
        new Unavailable({ runId, reason: 'No pending request under that id.' }),
      );
