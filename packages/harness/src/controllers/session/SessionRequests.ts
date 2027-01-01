/**
 * Handle a surface's request once, with an `Outcome` or request error.
 * Check the listing once for ordinary commands. Stop can precede a start,
 * and the inbox checks its recipient in submission order.
 */
import { ConfigProvider, Context, Effect, Path } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

import { DELIVERY_ATTRIBUTE } from '@shared/deliveryTags';
import { Inbox } from '@agent/followUp/Inbox';
import { humanGrant } from '@agent/runtime/runGrants';
import { forkRun } from '@agent/runtime/forkRun';
import { continuationOf } from '@agent/storage/continuation';
import { readAgentConfig, readRunBinding } from '@agent/storage/runOwnership';
import { acceptSwitch } from '@agent/runtime/modelAccess/routeDecision';
import { attachedMedia } from '@agent/runtime/run/mediaInput';
import { RunLive, RunRegistry } from '@agent/runtime/runRegistry';
import type { RunControls } from '@agent/runtime/runs';
import type { RunServices } from '@tools/toolServices';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { readModelSettings } from '@model/modelSettings';
import { AppState } from '@shared/config/settings';
import { GlobalValues } from '@platform/processRuntime';
import { Secrets } from '@platform/secrets';
import { SessionRoots } from '@platform/workspaceRoots';
import { type ApprovalGrants } from '@shared/approvalBypassKind';
import {
  type CommitOrdinal,
  describeRejection,
  externalAgentOf,
  isLoopDriven,
  RUN_OUTCOME,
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
import {
  failedTurnOf,
  outcomeOf,
  type RunView,
} from '@shared/session/sessionView';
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
    : humanGrant([change.bypass], change.enabled);

/** The run action a request performs, where the run's `actions` gates it. */
const GATED_ACTIONS: Partial<Record<RuntimeCommand['kind'], RunAction>> = {
  'run.compact': 'compact',
  'run.rewriteDraft': 'rewriteDraft',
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
const controlsOf = (runId: RunId) =>
  RunRegistry.use((runs) => runs.get(runId)?.controls ?? Effect.undefined);

/** Ask the loop that runs `runId` here, and answer whether one was attached:
 *  a loop that has left is never asked. */
const askLoop = (
  runId: RunId,
  ask: (controls: RunControls) => Effect.Effect<void>,
) =>
  Effect.tx(
    Effect.flatMap(controlsOf(runId), (controls) =>
      controls === undefined
        ? Effect.succeed(false)
        : Effect.as(ask(controls), true),
    ),
  );

/** Send a run's failed turn again. A loop waiting here takes it at once; a
 *  run nobody runs here is resumed first, to wait where its rows left it. */
const retry = Effect.fn('SessionRequests.retry')(function* (
  runId: RunId,
): Effect.fn.Return<Outcome, RequestError, RunRegistry | SessionViewAccess> {
  const ask = askLoop(runId, ({ retry }) => retry);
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
 * Answer a request waiting here (`SessionApprovals.answer`). A request
 * lives only while the call that asked waits in this process: one of a run
 * not running here has nothing to answer, and its call asks again if the
 * run runs again.
 */
const decideSurfaceRequest = Effect.fn('SessionRequests.decide')(function* (
  req: Extract<RuntimeCommand, { kind: 'request.decide' }>,
): Effect.fn.Return<
  Outcome,
  RequestError,
  Approvals | RunRegistry | SessionViewAccess
> {
  const { runId, requestId, decision, grant } = req;
  const answered = yield* (yield* Approvals)
    .answer(runId, requestId, decision, grant)
    .pipe(
      Effect.mapError(requestErrorOf('The approval change could not be saved')),
    );
  if (!answered) return yield* notWaiting(runId);
  return done;
});

/** Why a run cannot switch its model, as the sentence a person reads. */
const notSwitched = (reason: string) =>
  Effect.fail(new Unavailable({ reason }));

/**
 * Whether `runId` can switch to `model`, decided once over the run's stored
 * rows, for a run its loop runs here and one nobody runs alike: the
 * configuration it switches and whether that already names the model, or
 * why it cannot. A conversation the harness drives is asked as its next
 * bind will ask it, over the backend its rows bound and the settings, with
 * the keys of the process's environment. A coding agent validates its own model ids; its
 * plugin must still be there to take one. `createdAt` is the run the
 * request named.
 */
const decideSwitch = Effect.fn('SessionRequests.decideSwitch')(
  function* (runId: RunId, model: string, createdAt: CommitOrdinal) {
    const facts = yield* (yield* SessionLog).facts(runId);
    const noun = yield* nounOf(runId);
    if (facts?.start?.commit !== createdAt)
      return yield* notSwitched(`The ${noun} is no longer open.`);
    const continuation = continuationOf(facts);
    const config = continuation.failed ? null : yield* readAgentConfig(facts);
    if (continuation.failed || !config)
      return yield* notSwitched(`This ${noun} runs no model to switch.`);
    if (config.model === model) return { config, unchanged: true };
    const { identity } = continuation.start;
    if (isLoopDriven(identity)) {
      const settings = yield* readModelSettings((yield* SessionRoots).config);
      const { backend } = yield* readRunBinding(runId);
      const rejected = yield* acceptSwitch(
        model,
        backend ?? undefined,
        settings,
      );
      if (rejected !== null) return yield* notSwitched(rejected);
    } else if (identity.kind === 'agent' && identity.tool !== undefined) {
      // The menu might still show a choice its owner no longer offers.
      // Check here without starting a plugin or consuming queued messages.
      const registered = yield* registeredAgent(externalAgentOf(identity.tool));
      if (registered === undefined)
        return yield* notSwitched(
          `The agent "${identity.tool}" is unavailable. This task's model cannot be changed.`,
        );
      if (!registered.enabled)
        return yield* notSwitched(
          `Turn on the plugin "${registered.owner.id}" to change this task's model.`,
        );
    }
    return { config, unchanged: false };
  },
  Effect.mapError((error) =>
    error instanceof Unavailable
      ? error
      : new Unavailable({
          reason: `The model switch could not be checked: ${error.message}`,
        }),
  ),
);

/**
 * A `/compact` or a model switch. A run whose loop runs here holds it in
 * memory until the loop takes it, as Codex does: a `/compact` at its next
 * request, waking a loop that waits for input; a switch at its next model
 * call or at once while it waits. A run that ends first commits the switch
 * with its end; a process that exits first drops it. A run nobody runs
 * here has no loop to compact, and its model is its newest `run.config`,
 * which a switch writes and its next resume binds. Whether it can switch
 * is decided the same way for both (`decideSwitch`).
 */
const control = Effect.fn('SessionRequests.control')(function* (
  req: Extract<RuntimeCommand, { kind: `run.${'compact' | 'model'}` }>,
  accepted: RunView,
) {
  const { runId } = req;
  const noun = runNoun(accepted);
  const unavailable = (reason: string) => new Unavailable({ reason });
  if (req.kind === 'run.compact')
    return (yield* askLoop(runId, ({ compact }) => compact))
      ? done
      : yield* unavailable(`This ${noun} has no conversation to compact.`);
  const { model } = req;
  const decided = decideSwitch(runId, model, accepted.createdAt);
  // A loop takes the switch only while it is attached, so its run's end
  // commits one it never reaches. It can have left while the switch was
  // decided.
  if ((yield* controlsOf(runId)) !== undefined) {
    yield* decided;
    if (yield* askLoop(runId, ({ switchModel }) => switchModel(model)))
      return done;
  }
  // No loop owns the run until the switch commits. Its next resume reads
  // the new configuration and applies the switch to its conversation.
  const log = yield* SessionLog;
  const switched = Effect.gen(function* () {
    const { config, unchanged } = yield* decided;
    if (unchanged) return;
    const row = configRow(runId, config, { modelId: model, backend: null });
    yield* log
      .transact((append) => runStateAppend(append)([row]))
      .pipe(Effect.uninterruptible);
  });
  return yield* (yield* RunRegistry).withInactiveRun(runId, switched).pipe(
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
        // A conversation whose turn failed waits for its next message.
        const status = failedTurnOf(sender)
          ? RUN_OUTCOME.FAILED
          : (outcomeOf(sender) ?? 'waiting');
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
                { name: DELIVERY_ATTRIBUTE.status, value: status },
              ],
              ...(status === RUN_OUTCOME.FAILED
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
      ]).pipe(Effect.map(([attached, text]) => ({ attached, ...text })));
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
      return yield* control(req, run);
    case 'run.modelCheck': {
      const refused = yield* Effect.forEach(new Set(req.models), (model) =>
        decideSwitch(runId, model, run.createdAt).pipe(
          Effect.as([]),
          Effect.catch(({ reason }) => Effect.succeed([[model, reason]])),
        ),
      );
      return {
        kind: 'modelCheck' as const,
        refused: Object.fromEntries(refused.flat()),
      };
    }
    case 'run.rewriteDraft': {
      const controls = yield* Effect.tx(controlsOf(runId));
      if (controls === undefined) return yield* noLongerOpen(runId);
      const text = yield* controls.rewriteDraft(req.text);
      return { kind: 'draft' as const, text };
    }
    case 'run.retry':
      return yield* retry(runId);
    case 'run.rename':
      return yield* rename(req);
    case 'run.fork':
      return yield* forkRun(view.record(runId), req.at ?? null).pipe(
        Effect.mapError(requestErrorOf('The conversation could not be forked')),
      );
    case 'request.decide':
      return yield* decideSurfaceRequest(req);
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
      // Applied once its `approval.policy` row is durable. Turning a bypass
      // on then approves what else waits behind it.
      return yield* Approvals.use((approvals) =>
        approvals.change(runId, policyEdit(req.change)),
      ).pipe(
        Effect.mapError(
          requestErrorOf('The approval change could not be saved'),
        ),
        Effect.as(done),
      );
  }
});

/** Bind the host's command handler after the session has its run registry.
 *  The runs themselves have no use for a host command handler. */
export class SessionRequests extends Context.Service<
  SessionRequests,
  {
    readonly request: (
      command: RuntimeCommand,
    ) => Effect.Effect<Outcome, RequestError>;
  }
>()('@texra-ai/worldline/session/SessionRequests') {
  static readonly make = Effect.fnUntraced(function* (
    session: Context.Context<SessionServices>,
  ): Effect.fn.Return<SessionRequests['Service'], never, RunServices> {
    const process = Context.pick(
      AppState,
      GlobalValues,
      Path.Path,
      ChildProcessSpawner,
      ToolRegistry,
      HostSkillSources,
      Secrets,
      SubscriptionAccounts,
    )(yield* Effect.context<RunServices>());
    // A switch is decided over the process's environment as it is. A launch
    // reads the project's `.env` afresh, and one it cannot read is a defect
    // there; a check answers with a sentence instead.
    const services = Context.merge(session, process).pipe(
      Context.add(
        ConfigProvider.ConfigProvider,
        yield* ConfigProvider.ConfigProvider,
      ),
    );
    return {
      request: (command) => Effect.provideContext(request(command), services),
    };
  });
}

/** A decision for a request that does not wait here: answered already,
 *  never asked, or of a run not running here, which has nothing to
 *  answer. */
const notWaiting = (runId: RunId) =>
  RunRegistry.use((runs) =>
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
        ),
  );
