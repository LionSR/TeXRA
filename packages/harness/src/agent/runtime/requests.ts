/**
 * A tool can ask the user a question. The runtime says who can approve an
 * operation, from the request itself and the call's hooks; the session's
 * `Approvals` decides it, as the request opens and while it waits. Only the
 * result of the call reaches stored history.
 */
import { Context, Effect, HashMap, Option, Scope } from 'effect';
import { SessionRoots } from '@platform/workspaceRoots';
import { Approvals, SessionViewAccess } from '@shared/session/runHistory';

import { ancestry } from '@shared/approvalBypassKind';
import {
  decisionFits,
  type AnsweredBy,
  type DecisionOf,
  type RequestPayload,
  type RequestDecision,
  type RunId,
  type ToolEditContent,
} from '@shared/schemas';
import type {
  ApprovalAsk,
  ApprovalDecision,
  HookAnswer,
} from '@shared/session/sessionApprovals';
import type { ToolContextShape } from '@tools/core/ToolTypes';
import type { ToolStep } from '@tools/sessionTools';

import { HostCapabilities } from './agentToolResolution';
import type { RunToolCall } from './RunCall';
import type { AgentRunShape } from './run/AgentRun';

/** What a run's approval-gated tools ask the policy: whether the run's work
 *  runs unasked. A run granted `all` (an Auto-approve launch) is asked
 *  nothing: every approval it would open is granted. */
const EXECUTABLE: ApprovalAsk = {
  kind: 'operation',
  answeredBy: 'all',
  hook: undefined,
};

/** Whether `runId`'s work runs unasked under the session's own policy:
 *  what a plugin hook's `permission_mode` and a coding agent's own sandbox
 *  or permissions follow. */
export const workAutoApproved = (
  runId: RunId,
): Effect.Effect<boolean, never, Approvals> =>
  Effect.map(
    Approvals,
    (approvals) => approvals.decide(runId, EXECUTABLE) === 'allow',
  );

// A pending edit has a separate preview, which the published payload lacks.
type Approval =
  | (Extract<RequestPayload, { kind: 'toolEdit' }> & {
      readonly preview: ToolEditContent;
    })
  | Exclude<RequestPayload, { kind: 'toolEdit' | 'userQuestion' }>;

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
      return 'bash';
    case 'toolEdit':
      return 'toolEdit';
    case 'toolCall':
    case 'proposal':
      return 'all';
    case 'pluginTrust':
      return request.data.native ? 'person' : 'all';
    case 'userQuestion':
      return 'person';
  }
}

/** Check before computing an edit preview or sharing a script's proposal.
 * A request that goes on to open is decided again as it opens. */
export const operationPermission = (
  runId: RunId,
  kind: 'toolEdit' | 'proposal',
  hook: HookAnswer,
): Effect.Effect<ApprovalDecision, never, Approvals> =>
  Effect.map(Approvals, (approvals) =>
    approvals.decide(runId, {
      kind: 'operation',
      answeredBy: answererOf({ kind }, hook),
      hook,
    }),
  );

/** Whether a step's approval-gated tools are withheld, read live from its
 *  session's policy, its grants and its host. A fresh run's opening reads
 *  its uncommitted `run.start`. */
export const approvalPromptsUnavailable = Effect.fn(
  'approvalPromptsUnavailable',
)(function* ({
  runId,
  entry,
}: Pick<AgentRunShape, 'runId'> & {
  readonly entry: Pick<AgentRunShape['entry'], 'start' | 'opening'>;
}): Effect.fn.Return<boolean, never, SessionViewAccess | Approvals> {
  const view = (yield* SessionViewAccess).reader.current().listing;
  const start = entry.opening.kind === 'register' ? entry.start : null;
  const line =
    start !== null && !HashMap.has(view.runs, runId)
      ? [start.grants, ...ancestry(view, start.parent?.id)]
      : undefined;
  return typeof (yield* Approvals).decide(runId, EXECUTABLE, line) === 'object';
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

/** Ask the session's approvals, which decide the request as it would be
 *  listed and wait for a person or a newly recorded grant where it waits. */
function openRequest<P extends Approval | Question>(
  approvals: Approvals['Service'],
  { runId, hook }: Pick<RunToolCall, 'runId' | 'hook'>,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>> {
  const payload: RequestPayload =
    request.kind === 'toolEdit'
      ? { kind: 'toolEdit', data: request.data }
      : request;
  return approvals
    .ask(
      { runId, payload, answeredBy: answererOf(request, hook), hook },
      request.kind === 'toolEdit' ? request.preview : undefined,
    )
    .pipe(Effect.flatMap((decision) => recordedDecision(request, decision)));
}

/** Built-in tools ask under the hook of the call making the request. */
export function requestApproval<P extends Approval>(
  call: Pick<RunToolCall, 'runId' | 'hook'>,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>, never, Approvals> {
  return Effect.flatMap(Approvals, (approvals) =>
    openRequest(approvals, call, request),
  );
}

/** The two interactions a plugin can use directly, shared by a response.
 * Read grants at use time so changes apply to the next call. */
export const callRequests = (
  runId: RunId,
): Effect.Effect<
  Pick<ToolContextShape, 'autoApproved' | 'askUser'>,
  never,
  Approvals
> =>
  Effect.map(Approvals, (approvals) => ({
    autoApproved: Effect.sync(
      () => approvals.decide(runId, EXECUTABLE) === 'allow',
    ),
    askUser: (data) =>
      openRequest(
        approvals,
        { runId, hook: undefined },
        { kind: 'userQuestion', data },
      ),
  }));
