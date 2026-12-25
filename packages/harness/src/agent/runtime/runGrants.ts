/**
 * The session's approvals: a run's grants, the policy its requests are
 * decided under, whether anyone here can answer one, and the requests
 * waiting on a person here.
 *
 * A run's grants have one owner, its `approval.policy` rows: a change is an
 * awaited commit of the run's next grants, read back from the rows, never a
 * value held here and published after. What a run's prompts bypass is read
 * from the session view on every check (`resolveBypass`), its own grants
 * first and then its ancestry's while the parent edge stands, so a toggle on
 * a parent reaches every descendant without a row of theirs. Every request
 * and every approval-gated tool is decided here ({@link decideApproval}),
 * and a request decided as it would be listed. A request waiting on a
 * person is held here alone, in memory, and published to the session
 * view's local snapshot. One value per session, served as its `Approvals`.
 */
import { Deferred, Effect, Option, Ref, SubscriptionRef } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/workspaceRoots';
import {
  ancestry,
  APPROVAL_BYPASS_KINDS,
  NO_APPROVAL_GRANTS,
  resolveBypass,
  type ApprovalBypassKind,
  type ApprovalGrants,
  type ApprovalGrantSource,
  type ApprovalPolicyLimit,
} from '@shared/approvalBypassKind';
import type { ApprovalPolicy } from '@shared/approvalPolicy';
import {
  answerMismatch,
  grantAnswering,
  type RequestDecision,
  type RunId,
} from '@shared/schemas';
import { Rejected } from '@shared/session/runtimeRequest';
import type {
  ApprovalAsk,
  ApprovalDecision,
  HookAnswer,
  SessionApprovals,
  WaitingRequest,
} from '@shared/session/sessionApprovals';
import type { PendingRequest } from '@shared/session/sessionView';
import { Settings } from '@shared/config/settings';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { APPROVAL_POLICY_SETTING } from '@shared/state/stateSettings';

import { Interactions } from './HostInteractions';

const CHANNEL = 'requests';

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
  readonly ask:
    | {
        readonly kind: 'operation';
        readonly granted: boolean;
        readonly hook: HookAnswer;
      }
    | { readonly kind: 'question' };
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

/** Whether two grants decide every kind alike: the same own values and
 *  the same limit, whatever order their keys were written in. */
const sameGrants = (a: ApprovalGrants, b: ApprovalGrants): boolean =>
  a.limit === b.limit &&
  APPROVAL_BYPASS_KINDS.every((kind) => a.own[kind] === b.own[kind]);

/** The `approval.policy` row that records `snapshot` as a run's grants. */
const policyRow = (runId: RunId, snapshot: ApprovalGrants) => ({
  type: 'approval.policy' as const,
  aggregateId: runId,
  snapshot,
});

/** A run's policy: the project's (`project`), narrowed by the strictest
 *  launch limit on its ancestry; without a run, the project's. */
function runPolicy(
  project: ApprovalPolicy,
  line: Iterable<ApprovalGrants>,
): ApprovalPolicy {
  for (const grants of line)
    if (grants.limit !== undefined) return grants.limit;
  return project;
}

/** What a request asks the policy: a question, or an operation
 *  `answeredBy` answers. */
const askOf = ({
  payload,
  answeredBy,
  hook,
}: Pick<PendingRequest, 'payload' | 'answeredBy'> & {
  readonly hook: HookAnswer;
}): ApprovalAsk =>
  payload.kind === 'userQuestion'
    ? { kind: 'question' }
    : { kind: 'operation', answeredBy, hook };

/** A waiting request with the answer its asker waits on. */
interface Waiting extends WaitingRequest {
  readonly answer: Deferred.Deferred<RequestDecision>;
}

/** The session's approvals over its view, its record door, its config and
 *  its host. `answeredFromView` says whether, with no host attached, a
 *  person answers from the view. `list` publishes the requests waiting
 *  here, whole, each time one starts or stops waiting: what the session's
 *  view lists. It reads them as it publishes, so the last to publish
 *  publishes the newest. */
export const sessionApprovals = (
  answeredFromView: boolean,
  list: (requests: () => readonly PendingRequest[]) => Effect.Effect<void>,
): Effect.Effect<
  SessionApprovals,
  never,
  SessionViewAccess | SessionLog | SessionRoots | Interactions
> =>
  Effect.gen(function* () {
    const { current } = (yield* SessionViewAccess).reader;
    const log = yield* SessionLog;
    const roots = yield* SessionRoots;
    const { host } = yield* Interactions;
    const lineOf = (runId: RunId | undefined) => [
      ...ancestry(current().listing, runId),
    ];
    /** Whether a grant along `line` answers a request `answeredBy` names. */
    const grantedOn = (
      line: readonly ApprovalGrants[],
      answeredBy: PendingRequest['answeredBy'],
    ) => grantAnswering((kind) => resolveBypass(line, kind), answeredBy);
    const policyOn = (line: readonly ApprovalGrants[]) =>
      runPolicy(Settings.get(roots.config, APPROVAL_POLICY_SETTING), line);
    // An attached host says whether it answers; one that says nothing
    // leaves it to the session's open.
    const answerable = (): boolean =>
      !(
        Option.getOrUndefined(SubscriptionRef.getUnsafe(host))
          ?.approvalPromptsUnavailable ?? !answeredFromView
      );
    // One a person answers asks as one a hook asked about: no policy,
    // grant or hook's `allow` answers it, and where no person can be asked
    // it is denied.
    const decide: SessionApprovals['decide'] = (
      runId,
      ask,
      line = lineOf(runId),
    ) =>
      decideApproval({
        policy: policyOn(line),
        canPresent: answerable(),
        ask:
          ask.kind === 'question'
            ? ask
            : {
                kind: 'operation',
                granted: grantedOn(line, ask.answeredBy),
                hook: ask.answeredBy === 'person' ? 'ask' : ask.hook,
              },
      });
    // In the order they were asked; each one leaves as its asker stops
    // waiting.
    const waiting = yield* Ref.make<ReadonlyMap<string, Waiting>>(new Map());
    const publish = list(() =>
      Array.from(Ref.getUnsafe(waiting).values(), ({ request }) => request),
    );
    /** Stop listing the request, and return it if it was still waiting. */
    const take = (runId: RunId, requestId: string) =>
      Ref.modify(waiting, (all) => {
        const held = all.get(requestId);
        if (held?.request.runId !== runId) return [undefined, all];
        const rest = new Map(all);
        rest.delete(requestId);
        return [held, rest];
      }).pipe(Effect.tap((held) => (held ? publish : Effect.void)));
    const waitingNow = (runId: RunId, requestId: string) =>
      Effect.map(Ref.get(waiting), (all) => {
        const held = all.get(requestId);
        return held?.request.runId === runId ? held : undefined;
      });
    // An answered request stops waiting before its asker wakes: nothing
    // lists or answers it twice.
    const give = Effect.fnUntraced(function* (
      runId: RunId,
      requestId: string,
      decision: RequestDecision,
    ) {
      const held = yield* take(runId, requestId);
      if (held === undefined) return false;
      return yield* Deferred.succeed(held.answer, decision);
    }, Effect.uninterruptible);
    /** Record `edit` of a run's grants, and approve every request waiting
     *  that a grant turned on answers, but `except`: a request a person's
     *  decision answers beside the grant. */
    const change = (
      runId: RunId,
      edit: (grants: ApprovalGrants) => ApprovalGrants,
      except?: string,
    ) =>
      log
        .transact((append) =>
          Effect.gen(function* () {
            const recorded =
              (yield* log.facts(runId))?.grants ?? NO_APPROVAL_GRANTS;
            const next = edit(recorded);
            if (!sameGrants(recorded, next))
              yield* append([policyRow(runId, next)]);
          }),
        )
        .pipe(
          // The view holds the grant now: every request it answers as it
          // would answer one opening, down the run's tree, is approved.
          Effect.andThen(Ref.get(waiting)),
          Effect.flatMap((all) =>
            Effect.forEach(
              all.values(),
              ({ request }) =>
                request.requestId !== except &&
                grantedOn(lineOf(request.runId), request.answeredBy)
                  ? give(request.runId, request.requestId, {
                      action: 'approve',
                    })
                  : Effect.void,
              { discard: true },
            ),
          ),
          // No interrupt between the commit and its approvals: a covered
          // request would go on waiting beside a grant already recorded.
          Effect.uninterruptible,
        );
    /** Decide `request` and list it where a person must answer it: the
     *  request waiting, or the decision it was given at once. */
    const open = (
      { hook, ...request }: Parameters<SessionApprovals['ask']>[0],
      preview: WaitingRequest['preview'],
    ) =>
      Effect.gen(function* () {
        // A restarted call may ask again under the same call id.
        // An answer from the previous window must reach only its own request.
        const held: Waiting = {
          request: { ...request, requestId: crypto.randomUUID() },
          preview,
          answer: yield* Deferred.make<RequestDecision>(),
        };
        // Decided in the step that lists it: a grant recorded since the
        // asker last read the policy answers it, unlisted.
        const decision = yield* Ref.modify(
          waiting,
          (all): readonly [ApprovalDecision, ReadonlyMap<string, Waiting>] => {
            const decided = decide(request.runId, askOf({ ...request, hook }));
            return decided === 'present'
              ? [decided, new Map(all).set(held.request.requestId, held)]
              : [decided, all];
          },
        );
        if (decision === 'present') {
          yield* publish;
          return held;
        }
        if (decision === 'allow') return null;
        yield* Effect.logWarning(
          `Denied ${request.payload.kind} request on run ${request.runId}. ${decision.reason}`,
        ).pipe(withLogChannel(CHANNEL));
        return decision;
      });
    return {
      bypass: (runId, kind) => resolveBypass(lineOf(runId), kind),
      get answerable() {
        return answerable();
      },
      decide,
      policy: (runId) => policyOn(lineOf(runId)),
      change: (runId, edit) => change(runId, edit),
      ask: (request, preview) =>
        Effect.acquireUseRelease(
          open(request, preview),
          (opened): Effect.Effect<RequestDecision> =>
            opened === null
              ? Effect.succeed({ action: 'approve' })
              : 'answer' in opened
                ? Deferred.await(opened.answer)
                : Effect.succeed(opened),
          // An asker that stops unanswered leaves here.
          (opened) =>
            opened !== null && 'answer' in opened
              ? take(request.runId, opened.request.requestId)
              : Effect.void,
        ),
      waiting: waitingNow,
      answer: (runId, requestId, decision, grant) =>
        Effect.gen(function* () {
          const held = yield* waitingNow(runId, requestId);
          if (held === undefined) return false;
          const reason = answerMismatch(held.request, decision, grant);
          if (reason) return yield* new Rejected({ reason });
          if (grant === undefined)
            return yield* give(runId, requestId, decision);
          // A window that disconnects interrupts its request. None between
          // the two: the grant would be recorded and this request left
          // waiting.
          return yield* change(
            runId,
            humanGrant([grant], true),
            requestId,
          ).pipe(
            Effect.andThen(give(runId, requestId, decision)),
            Effect.uninterruptible,
          );
        }),
    };
  });

/** The human values a run's ancestry gives it, as grants of its own: what a
 *  run keeps when its edge goes, or a conversation's next round starts
 *  with. */
export function inheritedGrants(
  source: ApprovalGrantSource,
  runId: RunId,
): ApprovalGrants {
  const own: Partial<Record<ApprovalBypassKind, 'on' | 'off'>> = {};
  let limit: ApprovalPolicyLimit | undefined;
  for (const grants of ancestry(source, runId)) {
    limit ??= grants.limit;
    for (const kind of APPROVAL_BYPASS_KINDS) {
      const value = grants.own[kind];
      if (value !== undefined) own[kind] ??= value;
    }
  }
  return { own, ...(limit !== undefined && { limit }) };
}

/** A person's value for some kinds of one run. `all` sets every kind, as
 *  the grant's own wording promises. */
export const humanGrant =
  (kinds: readonly ApprovalBypassKind[], enabled: boolean) =>
  (grants: ApprovalGrants): ApprovalGrants => ({
    ...grants,
    own: {
      ...grants.own,
      ...Object.fromEntries(
        (kinds.includes('all') ? APPROVAL_BYPASS_KINDS : kinds).map((kind) => [
          kind,
          enabled ? 'on' : 'off',
        ]),
      ),
    },
  });
