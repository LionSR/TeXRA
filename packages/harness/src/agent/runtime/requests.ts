/**
 * A run's questions to a person. Every asker (a tool call's request, a
 * script's shared agent request) opens through the one door
 * ({@link openRequest}): when the session's policy answers the request (a
 * `yolo` policy, a grant that covers it, nobody to ask) the asker takes
 * that answer at once; otherwise the request waits in the session's memory
 * (`SessionApprovals.ask`), listed in the session view, until a surface
 * answers it or a grant turned on meanwhile covers it. Nothing of a
 * request is stored, as in Codex and opencode: its outcome reaches the
 * model as the asking call's result, and a call that was waiting when its
 * run stopped or its process exited asks again only if it runs again.
 *
 * Who answers a request (`answeredBy`) is decided once, as it opens
 * ({@link answererOf}): its operation's grant ({@link OPERATIONS}), or a
 * person when the call's hooks asked or it asks about no operation. The
 * policy's answer as it opens and a grant turned on while it waits
 * (`SessionApprovals.change`) both read it, so they agree. A command, an
 * edit, a plugin's trust and a delegation proposal reach the door already
 * decided by {@link operationPermission}, so they present.
 */

import { Context, Effect, HashMap, Option, Scope } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { Approvals, SessionViewAccess } from '@shared/session/runHistory';

import { ancestry, resolveBypass } from '@shared/approvalBypassKind';
import type { ApprovalPolicy } from '@shared/approvalPolicy';
import {
  grantAnswering,
  decisionFits,
  type AnsweredBy,
  type DecisionOf,
  type RequestPayload,
  type RequestDecision,
  type RunId,
  type ToolEditContent,
} from '@shared/schemas';
import type {
  ApprovalOperation,
  HookAnswer,
  SessionApprovals,
} from '@shared/session/sessionApprovals';
import type { ToolStep } from '@tools/sessionTools';

import { HostCapabilities, type StepToolInputs } from './agentToolResolution';
import { Interactions } from './HostInteractions';
import { runPolicy } from './runGrants';
import type { AgentRunShape } from './run/AgentRun';
import type { SessionRequestsShape } from './SessionHandle';

/** The session's approvals and its presentation host: what the policy's
 *  answers read. */
const policyOwners = Effect.all({
  approvals: Approvals,
  interactions: Interactions,
});
type PolicyOwners = Effect.Success<typeof policyOwners>;

/**
 * What a request asks, as the policy reads it: a guarded operation (which a
 * grant may answer, with what the call's `PreToolUse` hooks said), or a
 * question only a person can answer.
 */
type ApprovalAsk =
  | {
      readonly kind: 'operation';
      readonly granted: boolean;
      readonly hook: HookAnswer;
    }
  | { readonly kind: 'question' };

/** The policy's answer: run unasked, show a person the prompt, or deny with
 *  the reason the request records. */
type ApprovalDecision =
  | 'allow'
  | 'present'
  | { readonly action: 'deny'; readonly reason: string };

const deny = (reason: string): ApprovalDecision => ({
  action: 'deny',
  reason,
});

/**
 * The one reading of the policy for a request, from what holds at request
 * time. `yolo` or a grant allows an operation no hook routed to a person;
 * `yolo` answers no question on a person's behalf. What is left
 * needs a prompt, which a hook's `allow` answers.
 */
export function decideApproval(input: {
  readonly policy: ApprovalPolicy;
  readonly canPresent: boolean;
  readonly ask: ApprovalAsk;
}): ApprovalDecision {
  const { policy, canPresent, ask } = input;
  if (policy === 'yolo' || (ask.kind === 'operation' && ask.granted)) {
    if (ask.kind === 'question')
      return deny(
        'User question requires human input; yolo mode cannot synthesize an answer.',
      );
    if (ask.hook !== 'ask') return 'allow';
  }
  if (!canPresent)
    return deny(
      'Interactive approval requires a prompt; this run cannot present one.',
    );
  return ask.kind === 'operation' && ask.hook === 'allow' ? 'allow' : 'present';
}

/** The policy's answer for `ask` on `runId`, under what the session's host
 *  can answer, read live: a host attached after a run started still
 *  answers for it. */
const policyAnswer = (
  owners: {
    readonly approvals: Pick<SessionApprovals, 'policy'>;
    readonly interactions: Pick<
      Interactions['Service'],
      'approvalPromptsUnavailable'
    >;
  },
  runId: RunId,
  ask: ApprovalAsk,
  policy = owners.approvals.policy(runId),
): ApprovalDecision =>
  decideApproval({
    policy,
    canPresent: !owners.interactions.approvalPromptsUnavailable,
    ask,
  });

/** The policy's answer for a run's approval-gated tools: whether a step
 *  withholds them, and whether the run's work runs unasked
 *  ({@link workAutoApproved}). A run whose delegated work is bypassed (an
 *  Auto-approve launch) is asked nothing: every approval it would open is
 *  granted. */
const decideExecutable = (
  owners: PolicyOwners,
  runId: RunId,
  policy = owners.approvals.policy(runId),
  granted = owners.approvals.bypass(runId, 'superYolo') !== null,
): ApprovalDecision =>
  policyAnswer(
    owners,
    runId,
    { kind: 'operation', granted, hook: undefined },
    policy,
  );

/** Whether `runId`'s work runs unasked under the session's own policy
 *  ({@link decideExecutable} allows): what a plugin hook's `permission_mode`
 *  and a coding agent's own sandbox or permissions follow. */
export const workAutoApproved = (
  runId: RunId,
): Effect.Effect<boolean, never, Approvals | Interactions> =>
  Effect.map(
    policyOwners,
    (owners) => decideExecutable(owners, runId) === 'allow',
  );

/** Each operation a run asks permission for: the grant that answers it, or
 *  a person. A call of a tool that declares no `command.grant` takes the
 *  run's delegated-work grant, so a command grant never approves it.
 *  Trusting a plugin's native code is a person's own answer, whatever the
 *  policy, a grant or a hook says. */
const OPERATIONS = {
  bash: 'bash',
  call: 'superYolo',
  toolEdit: 'toolEdit',
  plan: 'superYolo',
  proposal: 'superYolo',
  trust: 'person',
} as const satisfies Record<ApprovalOperation, AnsweredBy>;

/** The operation `payload` asks permission for, where its kind says which;
 *  a command names its own as it opens (the guard's `commandApproval`).
 *  Trusting a plugin is a call's, unless the plugin carries native code. */
export const operationOf = (
  payload: RequestPayload,
): ApprovalOperation | undefined => {
  switch (payload.kind) {
    case 'toolEdit':
      return 'toolEdit';
    case 'planApproval':
      return 'plan';
    case 'proposal':
      return 'proposal';
    case 'pluginTrust':
      return payload.data.native ? 'trust' : 'call';
    case 'bash':
    case 'userQuestion':
      return undefined;
  }
};

/** Who answers a request about `operation`, given what the call's hooks
 *  said: a person when a hook asked or there is no operation (a question),
 *  else the operation's grant or a person. */
const answererOf = (
  operation: ApprovalOperation | undefined,
  hook: HookAnswer,
): AnsweredBy =>
  operation === undefined || hook === 'ask' ? 'person' : OPERATIONS[operation];

/** What a request about an operation asks the policy: whether a grant
 *  answers the request `answeredBy` names, and what the call's
 *  `PreToolUse` hooks said. A request a person answers asks as one a hook
 *  asked about: no policy, grant or hook's `allow` answers it, and where no
 *  person can be asked it is denied. */
const operationAsk = (
  approvals: Pick<SessionApprovals, 'bypass'>,
  runId: RunId,
  answeredBy: AnsweredBy,
  hook: HookAnswer,
): ApprovalAsk => ({
  kind: 'operation',
  granted: grantAnswering(
    (kind) => approvals.bypass(runId, kind) !== null,
    answeredBy,
  ),
  hook: answeredBy === 'person' ? 'ask' : hook,
});

/** The session's one reading of the policy for an operation of a run
 *  before a request about it opens: what such a request would be answered
 *  with as it opens, under what the call's hooks said. */
export const operationPermission = (
  runId: RunId,
  operation: ApprovalOperation,
  hook: HookAnswer,
): Effect.Effect<ApprovalDecision, never, Approvals | Interactions> =>
  Effect.map(policyOwners, (owners) =>
    policyAnswer(
      owners,
      runId,
      operationAsk(owners.approvals, runId, answererOf(operation, hook), hook),
    ),
  );

/** The policy's answer for one request, or undefined when a person
 *  answers: a plan, a command, an edit or a proposal is an operation a
 *  grant may answer; a question is denied under `yolo` rather than
 *  answered on a person's behalf. */
function answerFor(
  owners: PolicyOwners,
  runId: RunId,
  payload: RequestPayload,
  answeredBy: AnsweredBy,
  hook: HookAnswer,
): RequestDecision | undefined {
  const ask = ((): ApprovalAsk => {
    switch (payload.kind) {
      case 'planApproval':
      case 'proposal':
      case 'toolEdit':
      case 'bash':
      case 'pluginTrust':
        return operationAsk(owners.approvals, runId, answeredBy, hook);
      case 'userQuestion':
        return { kind: 'question' };
    }
  })();
  const answer = policyAnswer(owners, runId, ask);
  if (answer === 'present') return undefined;
  return answer === 'allow' ? { action: 'approve' } : answer;
}

/** Whether a step's approval-gated tools are withheld, read live from its
 *  session's policy, its grants and its host. A fresh run's opening reads
 *  its uncommitted `run.start`. */
export const liveToolGates = Effect.fn('liveToolGates')(function* ({
  runId,
  entry,
}: Pick<AgentRunShape, 'runId'> & {
  readonly entry: Pick<AgentRunShape['entry'], 'start' | 'opening'>;
}): Effect.fn.Return<
  Pick<StepToolInputs, 'approvalPromptsUnavailable'>,
  never,
  SessionViewAccess | Approvals | Interactions
> {
  const owners = yield* policyOwners;
  const view = (yield* SessionViewAccess).current().listing;
  const start = entry.opening.kind === 'register' ? entry.start : null;
  const line =
    start !== null && !HashMap.has(view.runs, runId)
      ? [start.grants, ...ancestry(view, start.parent?.id)]
      : [...ancestry(view, runId)];
  const policy = runPolicy(owners.approvals.policy(), line);
  const bypassed = resolveBypass(line, 'superYolo') !== null;
  return {
    approvalPromptsUnavailable:
      typeof decideExecutable(owners, runId, policy, bypassed) === 'object',
  };
});

/** What the session's host serves now: the union of what each plugin of
 *  the step's capability-gated tools says (`HostCapabilities`), each read
 *  from its own services; none without one. */
export const hostCapabilitiesOf = (
  step: ToolStep,
  scope: Scope.Scope,
): Effect.Effect<ReadonlySet<string>, never, SessionRoots> => {
  const serving = new Set(
    [...step.entries.values()].flatMap(({ tool, plugin }) =>
      tool.hostCapability === undefined ? [] : [plugin],
    ),
  );
  return Effect.gen(function* () {
    const { storage } = yield* SessionRoots;
    const served = yield* Effect.forEach(serving, (plugin) =>
      Scope.provide(step.services(new Set([plugin])), scope).pipe(
        Effect.map((services) =>
          Option.match(Context.getOption(services, HostCapabilities), {
            onNone: () => [],
            onSome: ({ of }) => [...of(storage)],
          }),
        ),
      ),
    );
    return new Set(served.flat());
  });
};

const CHANNEL = 'requests';

/** A recorded decision, as its request takes it: a surface's answer is
 *  checked before it is given and the runtime's own writers use only
 *  actions the request takes, so any other is a defect. */
export const recordedDecision = <P extends Parameters<typeof decisionFits>[0]>(
  request: P,
  decision: RequestDecision,
): Effect.Effect<DecisionOf<P['kind']>> =>
  decisionFits(request, decision)
    ? Effect.succeed(decision)
    : Effect.die(
        new Error(
          `A ${request.kind} request was answered with "${decision.action}", which it does not take.`,
        ),
      );

/** How {@link openRequest} opens a request: what it asks about beside its
 *  payload. */
interface RequestOpening {
  /** What `request.preview` shows of it: a tool edit's content. */
  readonly preview?: ToolEditContent;
  /** What the call's `PreToolUse` hooks said. */
  readonly hook?: HookAnswer;
  /** What the request asks permission for, where its kind does not say:
   *  a command's operation. */
  readonly operation?: ApprovalOperation;
}

/**
 * Ask `payload` on behalf of `runId` under `requestId`, naming who answers
 * it ({@link answererOf}): the policy's own answer when the policy answers
 * it, else a person's, waited for while the request is listed in the
 * session's memory (`SessionApprovals.ask`). The one door every asker opens
 * through. Nothing is written: the request's outcome reaches the model as
 * the asking call's result, and a call interrupted while it waits (its run
 * stopped, its process exited) leaves nothing behind.
 */
export const openRequest = <P extends RequestPayload>(
  runId: RunId,
  requestId: string,
  payload: P,
  opening: RequestOpening = {},
): Effect.Effect<DecisionOf<P['kind']>, never, Approvals | Interactions> =>
  Effect.gen(function* () {
    const owners = yield* policyOwners;
    const { hook } = opening;
    const answeredBy = answererOf(
      opening.operation ?? operationOf(payload),
      hook,
    );
    const answer = answerFor(owners, runId, payload, answeredBy, hook);
    if (answer?.action === 'deny')
      yield* Effect.logWarning(
        `Request ${requestId} of run ${runId} denied: ${answer.reason}`,
      ).pipe(withLogChannel(CHANNEL));
    const decision =
      answer ??
      (yield* owners.approvals.ask(
        { runId, requestId, payload, answeredBy },
        opening.preview,
      ));
    return yield* recordedDecision(payload, decision);
  });

/** The session's requests ({@link SessionRequestsShape}): the one handler
 *  of every request a surface issues. */
export class SessionRequests extends Context.Service<
  SessionRequests,
  SessionRequestsShape
>()('@texra-ai/worldline/session/SessionRequests') {}
