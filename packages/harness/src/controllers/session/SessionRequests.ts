/**
 * Handle a surface's request once, with an `Outcome` or request error.
 * Check sequence rows and ownership first; `submitFollowUp` checks messages.
 */
import { Context, Effect, FileSystem, Path } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { submitFollowUp } from '@agent/followUp/ToolUseFollowUp';
import { resumeOwner } from '@agent/runtime/resumeRun';
import { Inbox } from '@agent/followUp/Inbox';
import { decideRequest } from '@agent/runtime/requests';
import { humanGrant } from '@agent/runtime/runGrants';
import { forkRun } from '@agent/runtime/forkRun';
import { attachedMedia } from '@agent/runtime/run/mediaInput';
import { RunRegistry } from '@agent/runtime/runRegistry';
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
  describeRefusal,
  readToolEditContent,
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
 * row is durable. Turning a bypass on approves what else waits behind it in
 * the grant's own transaction (`approvalsUnder`).
 */
const setPolicy = (
  change: PolicyChange,
  /** A request of the run the grant leaves to its own decision
   *  (`SessionApprovals.change`). */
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

/** The pending request `requestId` of run `runId` in the view the request
 *  read as of its call. */
const pendingOf = (
  asOfCall: Effect.Effect<SessionView>,
  runId: RunId,
  requestId: string,
) =>
  Effect.map(asOfCall, (view) =>
    view.requests.find(
      (row) => row.runId === runId && row.requestId === requestId,
    ),
  );

/**
 * Decide a pending request, refused before its grant when the request does
 * not take the answer. One a fiber here waits on is one checked
 * transaction: `decideRequest`, or with a grant `Approvals.decideUnder`,
 * where the grant lands whatever the request's state, so a request the run
 * opens once it reads the decision is approved as it opens. One of a run no
 * fiber here drives is answered by resuming that run: the registry holds
 * the answer, and the run's activation commits it behind its
 * `run.activate`, so the call that asked starts again and reads it. A
 * resume that is refused rejects the decision with the resume's reason, as
 * it does a message.
 */
const decideSurfaceRequest = Effect.fn('SessionRequests.decide')(function* (
  req: Extract<RuntimeCommand, { kind: 'request.decide' }>,
  runs: RunRegistry['Service'],
  asOfCall: Effect.Effect<SessionView>,
): Effect.fn.Return<Outcome, RequestError, GlobalValues | SessionServices> {
  const { runId, requestId, decision, grant } = req;
  const pending = yield* pendingOf(asOfCall, runId, requestId);
  if (pending === undefined) return yield* notPending(runId);
  const reason = answerMismatch(pending, decision, grant);
  if (reason) return yield* new Rejected({ reason });
  const rejected = writeRejection(runId, 'The decision could not be recorded');
  const change: PolicyChange | null =
    grant == null
      ? null
      : { field: 'bypass', runId, bypass: grant, enabled: true };
  const decided: Effect.Effect<
    boolean,
    DatabaseReadFailed | LogWriteError,
    SessionLog | Approvals
  > =
    change === null
      ? decideRequest(runId, requestId, decision)
      : Approvals.use((approvals) =>
          approvals.decideUnder(runId, requestId, decision, policyEdit(change)),
        );
  const write = Effect.mapError(decided, rejected);
  // The call that asked waits on the request here: the transaction
  // decides it.
  if (runs.get(runId) !== undefined) {
    if (!(yield* write)) return yield* notPending(runId);
    return done;
  }
  // Nobody waits on the request: its run resumes for the answer, itself
  // or through the parent whose open call owns it. The grant lands now
  // and answers the run's other open requests it covers, but not this
  // one, whose decision is the person's and commits after the activation.
  if (change !== null) yield* setPolicy(change, requestId);
  runs.holdAnswer(runId, requestId, decision);
  const resumed = yield* resumeOwner(runId).pipe(
    Effect.mapError(rejected),
    Effect.onError(() => Effect.sync(() => runs.dropAnswer(runId, requestId))),
  );
  if ('failed' in resumed) {
    runs.dropAnswer(runId, requestId);
    return yield* new Unavailable({
      runId,
      reason: describeRefusal(resumed.failed),
    });
  }
  // Where a fiber drives the run by now, its opening has committed its
  // activation, which took the answer for a request still open. Where none
  // does, its parent resumed and its open call starts the run again: that
  // activation takes the answer.
  yield* runs.opened(runId) ?? Effect.void;
  if (runs.get(runId) === undefined || !runs.dropAnswer(runId, requestId))
    return done;
  // A fiber drove the run before this resume, or the request was decided
  // meanwhile: the transaction decides, as for any held run.
  if (!(yield* write)) return yield* notPending(runId);
  return done;
});

/** Queued on the run's input, answered once the input holds it. A
 *  `/compact` needs the run's live loop. A model switch is queued for any
 *  run: its loop applies or refuses it at its next model boundary, here or
 *  at its next resume; a run held here refuses a model it cannot take at
 *  once. */
const viaInput = Effect.fn('SessionRequests.viaInput')(function* (
  req: Extract<RuntimeCommand, { kind: `run.${'compact' | 'model'}` }>,
  runs: RunRegistry['Service'],
): Effect.fn.Return<Outcome, RequestError, Inbox | SessionViewAccess> {
  const { runId } = req;
  const unavailable = (reason: string) => new Unavailable({ runId, reason });
  const failed = Effect.mapError((error: Error) => unavailable(error.message));
  const controls = runs.get(runId)?.controls;
  if (req.kind === 'run.compact' && controls === undefined)
    return yield* unavailable(
      `This ${yield* nounOf(runId)} has no conversation to compact.`,
    );
  if (req.kind === 'run.model' && controls !== undefined) {
    const refused = yield* controls
      .modelSwitchDisabledReason(req.model)
      .pipe(failed);
    if (refused !== undefined) return yield* unavailable(refused);
  }
  const control =
    req.kind === 'run.compact'
      ? { kind: 'compact' as const }
      : { kind: 'model' as const, model: req.model };
  const sent = yield* (yield* Inbox)
    .send(runId, { control, from: { kind: 'user' } })
    .pipe(failed);
  return sent.kind === 'refused'
    ? yield* unavailable('This conversation takes no more input.')
    : done;
});

const handle = (
  deps: SessionRequestsInit,
  req: Exclude<RuntimeCommand, { kind: 'run.stop' | `followUp.${string}` }>,
  accepted: AggregateState,
  runs: RunRegistry['Service'],
  asOfCall: Effect.Effect<SessionView>,
): Effect.Effect<Outcome, RequestError, RequestServices | SessionServices> => {
  switch (req.kind) {
    case 'run.delete':
      return deleteAcceptedRun(deps.log, req.runId, accepted, runs);
    case 'run.compact':
    case 'run.model':
      return viaInput(req, runs);
    case 'run.rename':
      return rename(req);
    case 'run.fork':
      return forkRun({ id: req.runId, uid: accepted.uid }, req.at ?? null).pipe(
        Effect.provideService(ToolRegistry, deps.plugins),
        Effect.catchIf((e) => !(e instanceof Rejected), Effect.die),
        Effect.map((runId): Outcome => ({ kind: 'forked', runId })),
      );
    case 'request.decide':
      return decideSurfaceRequest(req, runs, asOfCall);
    case 'request.preview':
      return Effect.flatMap(
        Effect.all([pendingOf(asOfCall, req.runId, req.requestId), SessionLog]),
        ([pending, log]): Effect.Effect<Outcome> =>
          pending?.payload.kind === 'toolEdit'
            ? readToolEditContent(log.blobs, pending.payload.data.content).pipe(
                Effect.map(({ originalContent, ...content }) => ({
                  kind: 'preview',
                  preview: {
                    ...content,
                    originalContent: originalContent ?? '',
                  },
                })),
              )
            : Effect.succeed({ kind: 'preview', preview: null }),
      );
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
    // The session's view as the log holds it at this call, read at most
    // once, for the gate and the handler (a pending request): the current
    // view trails the log, and a window fed by the log can ask (decide a
    // request it lists, say) before the view has applied the row. The
    // listing alone holds every open request (each the newest row of its
    // own key); a gate reads the run's rows too, where a damaged one
    // strands the run (`runActions`).
    const asOfCall =
      listed === undefined
        ? yield* Effect.cached(
            (yield* SessionViewAccess).read(gate === undefined ? [] : [runId]),
          )
        : Effect.succeed(listed);
    if (gate !== undefined) {
      // A run the view does not hold is left to `accept`.
      const run = (yield* asOfCall).runs.get(runId);
      if (run !== undefined && !run.actions.includes(gate))
        return yield* new Rejected({ reason: runActionRefusal(run, gate) });
    }
    const accepted = yield* accept(deps, runId);
    return yield* handle(deps, req, accepted, runs, asOfCall).pipe(
      Effect.provideContext(
        Context.merge(servicesOf(deps.services), yield* sessionServices),
      ),
    );
  });

  // cast: each case of `handle` answers with its own kind's outcome.
  const perKind = request as SessionRequestsShape['request'];
  return { request: perKind };
}

/** A decision for a request no longer pending: decided already, or never opened. */
const notPending = (runId: RunId): Unavailable =>
  new Unavailable({ runId, reason: 'No pending request under that id.' });
