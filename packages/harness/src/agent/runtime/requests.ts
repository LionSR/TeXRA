/**
 * A tool can ask the user a question. The runtime decides who can approve
 * an operation, from the request itself, the command a tool declared and
 * the call's hooks. A grant must cover the same operation on opening and
 * while it waits. Only the result of the call reaches stored history.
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
  HookAnswer,
  SessionApprovals,
} from '@shared/session/sessionApprovals';
import type { ToolCommand, ToolContextShape } from '@tools/core/ToolTypes';
import type { ToolStep } from '@tools/sessionTools';

import { HostCapabilities, type StepToolInputs } from './agentToolResolution';
import { Interactions } from './HostInteractions';
import type { RunToolCall } from './RunCall';
import { runPolicy } from './runGrants';
import type { AgentRunShape } from './run/AgentRun';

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
 * needs a prompt, which a hook's `allow` answers in a person's place, on
 * a host that cannot prompt too.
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
  if (ask.kind === 'operation' && ask.hook === 'allow') return 'allow';
  if (!canPresent)
    return deny(
      'Interactive approval requires a prompt; this run cannot present one.',
    );
  return 'present';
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

// A command brings the grant from its declaration, and a pending edit
// has a separate preview. Neither belongs in the published payload.
type Approval =
  | (Extract<RequestPayload, { kind: 'bash' }> &
      Pick<ToolCommand<never>, 'grant'>)
  | (Extract<RequestPayload, { kind: 'toolEdit' }> & {
      readonly preview: ToolEditContent;
    })
  | Exclude<RequestPayload, { kind: 'bash' | 'toolEdit' | 'userQuestion' }>;

type Question = Extract<RequestPayload, { kind: 'userQuestion' }>;

/** Only a shell command can use the shell grant. Trusting native code and
 * answering questions always take a person, as does a hook's explicit ask. */
function answererOf(
  request: Approval | Question | { readonly kind: 'toolEdit' | 'proposal' },
  hook: HookAnswer,
): AnsweredBy {
  if (hook === 'ask') return 'person';
  switch (request.kind) {
    case 'bash':
      return request.grant ?? 'superYolo';
    case 'toolEdit':
      return 'toolEdit';
    case 'planApproval':
    case 'proposal':
      return 'superYolo';
    case 'pluginTrust':
      return request.data.native ? 'person' : 'superYolo';
    case 'userQuestion':
      return 'person';
  }
}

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

/** Check before computing an edit preview or sharing a script's proposal.
 * A request that goes on to open reads the live policy again. */
export const operationPermission = (
  runId: RunId,
  kind: 'toolEdit' | 'proposal',
  hook: HookAnswer,
): Effect.Effect<ApprovalDecision, never, Approvals | Interactions> =>
  Effect.map(policyOwners, (owners) =>
    policyAnswer(
      owners,
      runId,
      operationAsk(owners.approvals, runId, answererOf({ kind }, hook), hook),
    ),
  );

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
  const view = (yield* SessionViewAccess).reader.current().listing;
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

/** Decide once, then wait for a person or a newly recorded grant. */
function openRequest<P extends Approval | Question>(
  owners: PolicyOwners,
  { runId, hook }: Pick<RunToolCall, 'runId' | 'hook'>,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>> {
  return Effect.gen(function* () {
    const answeredBy = answererOf(request, hook);
    const answer = policyAnswer(
      owners,
      runId,
      request.kind === 'userQuestion'
        ? { kind: 'question' }
        : operationAsk(owners.approvals, runId, answeredBy, hook),
    );
    if (typeof answer === 'object')
      yield* Effect.logWarning(
        `Denied ${request.kind} request on run ${runId}. ${answer.reason}`,
      ).pipe(withLogChannel(CHANNEL));
    if (answer !== 'present')
      return yield* recordedDecision(
        request,
        answer === 'allow' ? { action: 'approve' } : answer,
      );
    const payload: RequestPayload =
      request.kind === 'bash'
        ? { kind: 'bash', data: request.data }
        : request.kind === 'toolEdit'
          ? { kind: 'toolEdit', data: request.data }
          : request;
    const decision = yield* owners.approvals.ask(
      { runId, payload, answeredBy },
      request.kind === 'toolEdit' ? request.preview : undefined,
    );
    return yield* recordedDecision(request, decision);
  });
}

/** Built-in tools ask under the hook of the call making the request. */
export function requestApproval<P extends Approval>(
  call: Pick<RunToolCall, 'runId' | 'hook'>,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>, never, Approvals | Interactions> {
  return Effect.flatMap(policyOwners, (owners) =>
    openRequest(owners, call, request),
  );
}

/** The two interactions a plugin can use directly, shared by a response.
 * Read grants at use time so changes apply to the next call. */
export const callRequests = (
  runId: RunId,
): Effect.Effect<
  Pick<ToolContextShape, 'autoApproved' | 'askUser'>,
  never,
  Approvals | Interactions
> =>
  Effect.map(policyOwners, (owners) => ({
    autoApproved: Effect.sync(
      () => decideExecutable(owners, runId) === 'allow',
    ),
    askUser: (data) =>
      openRequest(owners, { runId }, { kind: 'userQuestion', data }),
  }));
