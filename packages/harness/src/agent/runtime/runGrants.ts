/**
 * The session's approvals: a run's grants, the policy its requests are
 * decided under, and the requests waiting on a person here.
 *
 * A run's grants have one owner, its `approval.policy` rows: a change is an
 * awaited commit of the run's next grants, read back from the rows, never a
 * value held here and published after. What a run's prompts bypass is read
 * from the session view on every check (`resolveBypass`), its own grants
 * first and then its ancestry's while the parent edge stands, so a toggle on
 * a parent reaches every descendant without a row of theirs. A request
 * waiting on a person is held here alone, in memory, and published to the
 * session view's local snapshot. One value per session, served as its
 * `Approvals`.
 */
import { Deferred, Effect, Ref } from 'effect';
import { SessionRoots } from '@platform/rootedFs';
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
  grantAnswering,
  type RequestDecision,
  type RunId,
} from '@shared/schemas';
import type {
  SessionApprovals,
  WaitingRequest,
} from '@shared/session/sessionApprovals';
import { runViewOf, type PendingRequest } from '@shared/session/sessionView';
import { Settings } from '@shared/config/settings';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { APPROVAL_POLICY_SETTING } from '@shared/state/stateSettings';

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
export function runPolicy(
  project: ApprovalPolicy,
  line: Iterable<ApprovalGrants>,
): ApprovalPolicy {
  for (const grants of line)
    if (grants.limit !== undefined) return grants.limit;
  return project;
}

/** A waiting request with the answer its asker waits on. */
interface Waiting extends WaitingRequest {
  readonly answer: Deferred.Deferred<RequestDecision>;
}

/** The session's approvals over its view, its record door and its
 *  config. `list` publishes the requests waiting here, whole, each time one
 *  starts or stops waiting: what the session's view lists. It reads them as
 *  it publishes, so the last to publish publishes the newest. */
export const sessionApprovals = (
  list: (requests: () => readonly PendingRequest[]) => Effect.Effect<void>,
): Effect.Effect<
  SessionApprovals,
  never,
  SessionViewAccess | SessionLog | SessionRoots
> =>
  Effect.gen(function* () {
    const { current } = (yield* SessionViewAccess).reader;
    const log = yield* SessionLog;
    const roots = yield* SessionRoots;
    const bypass: SessionApprovals['bypass'] = (runId, kind) =>
      resolveBypass(ancestry(current().listing, runId), kind);
    /** Whether a grant the run holds now answers `request`. */
    const granted = (
      request: Pick<PendingRequest, 'runId' | 'answeredBy'>,
    ): boolean => {
      const line = [...ancestry(current().listing, request.runId)];
      return grantAnswering(
        (kind) => resolveBypass(line, kind),
        request.answeredBy,
      );
    };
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
    // An answered request stops waiting before its asker wakes: nothing
    // lists or answers it twice.
    const answer: SessionApprovals['answer'] = Effect.fnUntraced(function* (
      runId,
      requestId,
      decision,
    ) {
      const held = yield* take(runId, requestId);
      if (held === undefined) return false;
      return yield* Deferred.succeed(held.answer, decision);
    }, Effect.uninterruptible);
    return {
      bypass,
      policy: (runId) =>
        runPolicy(
          Settings.getConfig(roots.config, APPROVAL_POLICY_SETTING),
          ancestry(current().listing, runId),
        ),
      change: (runId, edit, except) => {
        // The view has applied every change by the time it returns, so a
        // change the view already shows writes nothing.
        const shown = runViewOf(current().listing, runId)?.grants;
        if (shown !== undefined && sameGrants(shown, edit(shown)))
          return Effect.void;
        return log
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
                  request.requestId !== except && granted(request)
                    ? answer(request.runId, request.requestId, {
                        action: 'approve',
                      })
                    : Effect.void,
                { discard: true },
              ).pipe(Effect.uninterruptible),
            ),
          );
      },
      ask: (request, preview) =>
        Effect.acquireUseRelease(
          Effect.gen(function* () {
            // A restarted call may ask again under the same call id.
            // An answer from the previous window must reach only its own request.
            const held: Waiting = {
              request: { ...request, requestId: crypto.randomUUID() },
              preview,
              answer: yield* Deferred.make<RequestDecision>(),
            };
            // Waiting from the step that reads the grants: one recorded
            // since the asker read the policy answers it, unlisted.
            const waits = yield* Ref.modify(waiting, (all) =>
              granted(request)
                ? [false, all]
                : [true, new Map(all).set(held.request.requestId, held)],
            );
            if (!waits) return null;
            yield* publish;
            return held;
          }),
          (held) =>
            held === null
              ? Effect.succeed<RequestDecision>({ action: 'approve' })
              : Deferred.await(held.answer),
          // An asker that stops unanswered leaves here.
          (held) =>
            held === null
              ? Effect.void
              : take(request.runId, held.request.requestId),
        ),
      waiting: (runId, requestId) =>
        Effect.map(Ref.get(waiting), (all) => {
          const held = all.get(requestId);
          return held?.request.runId === runId ? held : undefined;
        }),
      answer,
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

/** A person's value for some kinds of one run. */
export const humanGrant =
  (kinds: readonly ApprovalBypassKind[], enabled: boolean) =>
  (grants: ApprovalGrants): ApprovalGrants => ({
    ...grants,
    own: {
      ...grants.own,
      ...Object.fromEntries(
        kinds.map((kind) => [kind, enabled ? 'on' : 'off']),
      ),
    },
  });
