/**
 * What a run asks a person. Its commands, edits and delegations run unasked:
 * only a question, a call a plugin's hook asked about, and trust in native
 * code are a person's, and the session's `Approvals` holds those while they
 * wait. Only the result of the call reaches stored history.
 */
import { Context, Effect, Option, Scope } from 'effect';
import { SessionRoots } from '@platform/workspaceRoots';
import { Approvals } from '@shared/session/runHistory';

import {
  decisionFits,
  type DecisionOf,
  type RequestPayload,
  type RequestDecision,
  type RunId,
  type ToolEditContent,
} from '@shared/schemas';
import type { ToolContextShape } from '@tools/core/ToolTypes';
import type { ToolStep } from '@tools/sessionTools';

import { HostCapabilities } from './agentToolResolution';
import type { RunToolCall } from './RunCall';

// A pending edit has a separate preview, which the published payload lacks.
type Approval =
  | (Extract<RequestPayload, { kind: 'toolEdit' }> & {
      readonly preview: ToolEditContent;
    })
  | Exclude<RequestPayload, { kind: 'toolEdit' | 'userQuestion' }>;

type Question = Extract<RequestPayload, { kind: 'userQuestion' }>;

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

/** Put the request to a person and wait for the answer. */
function openRequest<P extends Approval | Question>(
  approvals: Approvals['Service'],
  runId: RunId,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>> {
  const payload: RequestPayload =
    request.kind === 'toolEdit'
      ? { kind: 'toolEdit', data: request.data }
      : request;
  return approvals
    .ask(
      { runId, payload },
      request.kind === 'toolEdit' ? request.preview : undefined,
    )
    .pipe(Effect.flatMap((decision) => recordedDecision(request, decision)));
}

/** Ask about an operation under the hook of the call making it: a person,
 *  where a hook asked for one or the operation trusts native code, and
 *  otherwise nobody, as it is approved. */
export function requestApproval<P extends Approval>(
  { runId, hookAsks }: Pick<RunToolCall, 'runId' | 'hookAsks'>,
  request: P,
): Effect.Effect<DecisionOf<P['kind']>, never, Approvals> {
  return hookAsks === true ||
    (request.kind === 'pluginTrust' && request.data.native)
    ? Effect.flatMap(Approvals, (approvals) =>
        openRequest(approvals, runId, request),
      )
    : recordedDecision(request, { action: 'approve' });
}

/** The question channel a plugin's tool uses directly, shared by a
 *  response. */
export const callRequests = (
  runId: RunId,
): Effect.Effect<Pick<ToolContextShape, 'askUser'>, never, Approvals> =>
  Effect.map(Approvals, (approvals) => ({
    askUser: (data) =>
      openRequest(approvals, runId, { kind: 'userQuestion', data }),
  }));
