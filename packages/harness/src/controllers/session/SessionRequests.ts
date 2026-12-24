/**
 * Handle a surface's request once, with an `Outcome` or request error.
 * Check the listing once for ordinary commands. Stop can precede a start,
 * and the inbox checks its recipient in submission order.
 */
import { Context, Effect, FileSystem, Path } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { selectModel } from '@texra-ai/llm';

import { DELIVERY_ATTRIBUTE } from '@shared/deliveryTags';
import { Inbox } from '@agent/followUp/Inbox';
import { humanGrant } from '@agent/runtime/runGrants';
import { forkRun } from '@agent/runtime/forkRun';
import { continuationOf } from '@agent/storage/continuation';
import { readAgentConfig } from '@agent/storage/runOwnership';
import { attachedMedia } from '@agent/runtime/run/mediaInput';
import { RunLive, RunRegistry } from '@agent/runtime/runRegistry';
import type { RunControls } from '@agent/runtime/runs';
import type { RunServices } from '@tools/toolServices';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { unknownModelSentence } from '@model/computeModelOptions';
import { AppState } from '@shared/config/settings';
import { GlobalValues } from '@platform/processRuntime';
import { SessionRoots } from '@platform/workspaceRoots';
import {
  APPROVAL_BYPASS_KINDS,
  type ApprovalGrants,
} from '@shared/approvalBypassKind';
import {
  answerMismatch,
  describeRejection,
  externalAgentOf,
  isLoopDriven,
  type RunAction,
  type RunId,
  runNoun,
} from '@shared/schemas';
import {
  Rejected,
  Unavailable,
  type Outcome,
  type RequestError,
  type RuntimeCommand,
} from '@shared/session/runtimeRequest';
import { outcomeOf, type RunView } from '@shared/session/sessionView';
import {
  Approvals,
  runStateAppend,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { isRemovable } from '@shared/subagentFollowup';
import { runActionRejection } from '@shared/session/runActions';
import { configRow, descriptionRow } from '@shared/session/runFacts';
import { HostSkillSources, skillActivationText } from '@skills/runtimeSkills';
import { registeredAgent, ToolRegistry } from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';

import { resumeRun } from './resumeRun';

const done: Outcome = Object.freeze({ kind: 'done' } as const);
/** What the request names the run by (`runNoun`), from the session's view. */
const nounOf = (runId: RunId) =>
  SessionViewAccess.useSync((view) => runNoun(view.run(runId)));

/** How a session read or write the request made fails it: the request's own
 *  rejection as it is, and anything else as an `Unavailable` that says what
 *  was not done (`undone`) and why, a closed run's included. */
const requestErrorOf =
  (undone: string) =>
  (cause: Error): RequestError =>
    cause instanceof Rejected || cause instanceof Unavailable
      ? cause
      : new Unavailable({ reason: `${undone}: ${cause.message}` });

type PolicyChange = Extract<RuntimeCommand, { kind: 'policy.set' }>['change'];

/** Whether `change` only narrows a run (a bypass off, a lower limit): open
 *  on any run, live or not, where a widening needs a working run's `grant`. */
const narrows = (change: PolicyChange): boolean =>
  change.field === 'limit' || !change.enabled;

/** The edit a policy change makes to a run's grants: a limit only lowers;
 *  `all` sets the command and edit grants with it. */
const policyEdit = (
  change: PolicyChange,
): ((grants: ApprovalGrants) => ApprovalGrants) =>
  change.field === 'limit'
    ? (grants) => ({ ...grants, limit: change.limit })
    : humanGrant(
        change.bypass === 'all' ? APPROVAL_BYPASS_KINDS : [change.bypass],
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
    Effect.mapError(requestErrorOf('The approval change could not be saved')),
  );

/** The run action a request performs, where the run's `actions` gates it. */
const GATED_ACTIONS: Partial<Record<RuntimeCommand['kind'], RunAction>> = {
  'run.compact': 'compact',
  'run.retry': 'retry',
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

const noLongerOpen = (runId: RunId) =>
  Effect.flatMap(nounOf(runId), (noun) =>
    Effect.fail(new Unavailable({ reason: `The ${noun} is no longer open.` })),
  );

/** The controls of the loop that runs `runId` here, while one is attached. */
const controlsOf = (runId: RunId, runs: RunRegistry['Service']) =>
  Effect.suspend(() => runs.get(runId)?.controls ?? Effect.undefined);

/** Ask the loop that runs `runId` here, and answer whether one was attached:
 *  a loop that has left is never asked. */
const askLoop = (
  runId: RunId,
  runs: RunRegistry['Service'],
  ask: (controls: RunControls) => Effect.Effect<void>,
) =>
  Effect.tx(
    Effect.flatMap(controlsOf(runId, runs), (controls) =>
      controls === undefined
        ? Effect.succeed(false)
        : Effect.as(ask(controls), true),
    ),
  );

/** Send a run's failed turn again. A loop waiting here takes it at once; a
 *  run nobody runs here is resumed first, to wait where its rows left it. */
const retry = Effect.fn('SessionRequests.retry')(function* (
  runId: RunId,
  runs: RunRegistry['Service'],
): Effect.fn.Return<Outcome, RequestError, RunRegistry | SessionViewAccess> {
  const ask = askLoop(runId, runs, ({ retry }) => retry);
  if (yield* ask) return done;
  const resumed = yield* resumeRun(runId, {}).pipe(
    Effect.mapError(
      requestErrorOf('The task could not be continued to try again'),
    ),
  );
  if ('failed' in resumed)
    return yield* new Unavailable({
      reason: describeRejection(resumed.failed),
    });
  return (yield* ask) ? done : yield* noLongerOpen(runId);
});

/** The user's title: the run's `run.description` row. */
const rename = (
  req: Extract<RuntimeCommand, { kind: 'run.rename' }>,
): Effect.Effect<Outcome, RequestError, SessionLog> =>
  SessionLog.use((log) =>
    log.transact([descriptionRow(req.runId, req.title, 'user')]),
  ).pipe(
    Effect.mapError(requestErrorOf('The title could not be saved')),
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
  const waiting = yield* approvals.waiting(runId, requestId);
  if (waiting === undefined) return yield* notWaiting(runId, runs);
  const reason = answerMismatch(waiting.request, decision, grant);
  if (reason) return yield* new Rejected({ reason });
  const answer = approvals.answer(runId, requestId, decision);
  // A window that disconnects interrupts its request. None between the two:
  // the grant would be recorded and this request left waiting.
  const answered =
    grant == null
      ? answer
      : setPolicy(
          { field: 'bypass', runId, bypass: grant, enabled: true },
          requestId,
        ).pipe(Effect.andThen(answer), Effect.uninterruptible);
  if (!(yield* answered)) return yield* notWaiting(runId, runs);
  return done;
});

/**
 * A `/compact` or a model switch. A run whose loop runs here holds it in
 * memory until the loop takes it, as Codex does: a `/compact` at its next
 * request, waking a loop that waits for input; a switch, which it refuses
 * at once for a model it cannot take, at its next model call or at once
 * while it waits. A run that ends first commits the switch with its end; a
 * process that exits first drops it. A run nobody runs
 * here has no loop to compact, and its model is its newest `run.config`,
 * which a switch writes and its next resume binds.
 */
const control = Effect.fn('SessionRequests.control')(function* (
  req: Extract<RuntimeCommand, { kind: `run.${'compact' | 'model'}` }>,
  accepted: RunView,
  runs: RunRegistry['Service'],
): Effect.fn.Return<
  Outcome,
  RequestError,
  AppState | SessionLog | SessionViewAccess | ToolRegistry
> {
  const { runId } = req;
  const noun = runNoun(accepted);
  const unavailable = (reason: string) => new Unavailable({ reason });
  const failed = Effect.mapError((error: Error) => unavailable(error.message));
  if (req.kind === 'run.compact')
    return (yield* askLoop(runId, runs, ({ compact }) => compact))
      ? done
      : yield* unavailable(`This ${noun} has no conversation to compact.`);
  const { model } = req;
  const refused = yield* controlsOf(runId, runs).pipe(
    Effect.flatMap(
      (controls) =>
        controls?.modelSwitchDisabledReason(model) ?? Effect.undefined,
    ),
    failed,
  );
  if (refused !== undefined) return yield* unavailable(refused);
  // The loop can have left while its settings were read. It takes the switch
  // only while it is attached, so its run's end commits one it never reaches.
  if (yield* askLoop(runId, runs, ({ switchModel }) => switchModel(model)))
    return done;
  // No loop owns the run until the switch commits. Its next resume reads
  // the new configuration and applies the switch to its conversation.
  const log = yield* SessionLog;
  const switched = Effect.gen(function* () {
    const facts = yield* log.facts(runId);
    if (facts?.start?.commit !== accepted.createdAt)
      return yield* noLongerOpen(runId);
    const { identity } = facts.start;
    const continuation = continuationOf(facts);
    // A CLI validates its own model ids, just as on its first turn.
    if (isLoopDriven(identity) && selectModel(model) === undefined)
      return yield* unavailable(unknownModelSentence(model));
    if (!continuation.failed && continuation.config.model === model) return;
    const config = continuation.failed ? null : yield* readAgentConfig(facts);
    if (!config)
      return yield* unavailable(`This ${noun} runs no model to switch.`);
    // The menu might still show a choice its owner no longer offers.
    // Check here without starting a plugin or consuming queued messages.
    if (identity.kind === 'agent' && identity.tool !== undefined) {
      const registered = yield* registeredAgent(externalAgentOf(identity.tool));
      if (registered === undefined)
        return yield* unavailable(
          `The agent "${identity.tool}" is unavailable. This task's model cannot be changed.`,
        );
      if (!registered.enabled)
        return yield* unavailable(
          `Turn on the plugin "${registered.owner.id}" to change this task's model.`,
        );
    }
    const row = configRow(runId, config, { modelId: model, backend: null });
    yield* log
      .transact((append) => runStateAppend(append)([row]))
      .pipe(Effect.uninterruptible);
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

const request = Effect.fn('SessionRequests.request')(function* (
  req: RuntimeCommand,
) {
  // The inbox checks the run when it takes the message, keeping the
  // preparation of media and skills in the same order as the sends.
  if (req.kind === 'followUp.send' || req.kind === 'followUp.report') {
    const inbox = yield* Inbox;
    const send = Effect.gen(function* () {
      if (req.kind === 'followUp.report') {
        // The host checks the worker's turn in its own project. This
        // inbox can verify the recipient and deduplicate the delivery,
        // but cannot look up a worker in another project's history.
        const { runId, sender, target, output } = req;
        return yield* inbox.submit(
          runId,
          {
            from: { kind: 'run', runId: sender.runId },
            deliveryId: JSON.stringify([
              'task',
              sender.historyId,
              sender.runId,
              sender.createdAt,
              sender.activation,
              sender.turn,
            ]),
            delivery: {
              family: 'task',
              runId: sender.runId,
              attributes: [
                { name: DELIVERY_ATTRIBUTE.agent, value: sender.label },
                { name: 'project', value: sender.workspace },
                {
                  name: DELIVERY_ATTRIBUTE.status,
                  value: outcomeOf(sender) ?? 'waiting',
                },
              ],
              ...(outcomeOf(sender) === 'failed'
                ? { message: output.response }
                : { output }),
            },
          },
          { target, holdUntil: 'turn' },
        );
      }
      const roots = yield* SessionRoots;
      const skills = req.skills ?? [];
      // The skills the user activated lead the text the run reads, read with
      // the media in the run's send lane; the transcript shows what was
      // typed.
      const skillText =
        skills.length === 0
          ? Effect.succeed({})
          : skillActivationText(roots, skills, req.text).pipe(
              Effect.catchTag('StateReadFailed', (error) =>
                Effect.fail(
                  new Unavailable({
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
        attachedMedia(req.media ?? [], roots),
        skillText,
      ]).pipe(Effect.map(([media, text]) => ({ ...media, ...text })));
      return yield* inbox.submit(
        req.runId,
        {
          text: req.text,
          from: { kind: 'user', source: req.messageSource },
          deliveryId: req.messageSource?.deliveryId,
        },
        {
          target: req.target,
          holdUntil: req.holdUntil,
          prepare,
          apiKeys: req.apiKeys,
          ...(skills.length > 0 && { skills }),
        },
      );
    });
    const result = yield* send.pipe(
      Effect.mapError(requestErrorOf('The message could not be sent')),
    );
    if (result.status === 'failed')
      return yield* new Unavailable({
        reason: result.message,
      });
    return { kind: 'followUp' as const, ...result };
  }
  if (req.kind === 'followUp.remove') {
    const removed = yield* (yield* Inbox)
      .remove(req.runId, req.id, ({ content }) => isRemovable(content))
      .pipe(
        Effect.mapError(requestErrorOf('The message could not be removed')),
      );
    if (removed === null)
      return yield* new Rejected({
        reason: 'That message is no longer waiting: it was read or removed.',
      });
    return done;
  }
  const runs = yield* RunRegistry;
  const view = yield* SessionViewAccess;
  if (req.kind === 'run.stop') {
    const { runId, target } = req;
    // Only a bare id can stop a launch without rows. Once a run is
    // identified, keep its creation commit across any registry wait.
    let createdAt = target?.createdAt;
    if (target) {
      if (target.historyId !== view.reader.historyId)
        return yield* noLongerOpen(runId);
    } else if (runs.get(runId) === undefined) {
      yield* view.latest;
      createdAt = view.run(runId)?.createdAt;
    }
    const run = createdAt === undefined ? runId : { id: runId, createdAt };
    return yield* runs.stop(run, req.reason).pipe(
      // An unread setting or a refused row: the run is still in flight.
      Effect.catch((error) =>
        Effect.flatMap(nounOf(req.runId), (noun) =>
          Effect.fail(
            new Unavailable({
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
  // A window can ask before this process has applied the commit it saw.
  // Read the summary, its actions and any fork source from the same listing.
  yield* view.latest;
  const run = view.run(runId);
  if (!run) return yield* noLongerOpen(runId);
  const gate = gateOf(req);
  if (gate !== undefined && !run.actions.includes(gate))
    return yield* new Rejected({ reason: runActionRejection(run, gate) });
  switch (req.kind) {
    case 'run.delete':
      if (
        req.target &&
        (req.target.historyId !== view.reader.historyId ||
          req.target.createdAt !== run.createdAt)
      )
        return yield* noLongerOpen(runId);
      yield* runs.remove(run);
      return done;
    case 'run.compact':
    case 'run.model':
      return yield* control(req, run, runs);
    case 'run.retry':
      return yield* retry(runId, runs);
    case 'run.rename':
      return yield* rename(req);
    case 'run.fork':
      return yield* forkRun(view.record(runId), req.at ?? null).pipe(
        Effect.mapError(requestErrorOf('The conversation could not be forked')),
      );
    case 'request.decide':
      return yield* decideSurfaceRequest(req, runs);
    case 'request.preview':
      return yield* Approvals.use((approvals) =>
        Effect.map(
          approvals.waiting(req.runId, req.requestId),
          (held): Outcome => ({
            kind: 'preview',
            preview: held?.preview ?? null,
          }),
        ),
      );
    case 'policy.set':
      return yield* Effect.as(setPolicy(req.change), done);
  }
});

/** Bind the host's command handler after the session has its run registry.
 *  The runs themselves have no use for a host command handler. */
export class SessionRequests extends Context.Service<
  SessionRequests,
  (command: RuntimeCommand) => Effect.Effect<Outcome, RequestError>
>()('@texra-ai/worldline/session/SessionRequests') {
  static readonly make = Effect.fnUntraced(function* (
    session: Context.Context<SessionServices>,
  ) {
    const process = Context.pick(
      AppState,
      GlobalValues,
      FileSystem.FileSystem,
      Path.Path,
      ChildProcessSpawner,
      ToolRegistry,
      HostSkillSources,
    )(yield* Effect.context<RunServices>());
    const services = Context.merge(session, process);
    return (command: RuntimeCommand) =>
      Effect.provideContext(request(command), services);
  });
}

/** A decision for a request that does not wait here: answered already,
 *  never asked, or of a run not running here, which has nothing to
 *  answer. */
const notWaiting = (runId: RunId, runs: RunRegistry['Service']) =>
  runs.get(runId) === undefined
    ? Effect.flatMap(nounOf(runId), (noun) =>
        Effect.fail(
          new Unavailable({
            reason: `The ${noun} is not running, so no request of it waits for an answer; a call that was waiting asks again if it runs again.`,
          }),
        ),
      )
    : Effect.fail(
        new Unavailable({ reason: 'No pending request under that id.' }),
      );
