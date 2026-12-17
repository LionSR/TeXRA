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
import { Array as Arr, Deferred, Effect, Exit } from 'effect';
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
  type ToolEditContent,
} from '@shared/schemas';
import type { SessionApprovals } from '@shared/session/sessionApprovals';
import { runViewOf, type PendingRequest } from '@shared/session/sessionView';
import { Settings } from '@shared/config/settings';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';
import { APPROVAL_POLICY_SETTING } from '@shared/state/stateSettings';

/**
 * A run's grants once it activates again, or null when they stand as
 * recorded. A goal's grant does not outlive the activation that armed it:
 * the run's own goal ends, and a kind an ancestor's goal grants it is marked
 * `parent`, derived rather than chosen: the run follows its ancestry's human
 * values for it, live, and no longer that goal, which is not this
 * activation's either.
 */
export const activationPolicy = Effect.fn('activationPolicy')(function* (
  log: Pick<SessionLog['Service'], 'facts'>,
  runId: RunId,
) {
  // The activation is still in its transaction. Follow the stored
  // parent edges once and retain only the grants this decision uses.
  const seen = new Set<RunId>();
  const line: ApprovalGrants[] = [];
  for (let id: RunId | null = runId; id !== null && !seen.has(id);) {
    const facts: RunRows | null = yield* log.facts(id);
    if (!facts) break;
    seen.add(id);
    line.push(facts.grants ?? NO_APPROVAL_GRANTS);
    id = facts.start?.parent?.id ?? null;
  }
  const recorded = line[0] ?? NO_APPROVAL_GRANTS;
  const pinned = APPROVAL_BYPASS_KINDS.filter(
    (kind) =>
      !recorded.goal.includes(kind) && resolveBypass(line, kind) === 'goal',
  );
  if (recorded.goal.length === 0 && pinned.length === 0) return null;
  const own = { ...recorded.own };
  for (const kind of pinned) own[kind] = 'parent';
  return policyRow(runId, { ...recorded, own, goal: [] });
});

/** Whether two grants decide every kind alike: the same own value, the
 *  same goal grant and the same limit, whatever order their keys were
 *  written in. */
const sameGrants = (a: ApprovalGrants, b: ApprovalGrants): boolean =>
  a.limit === b.limit &&
  APPROVAL_BYPASS_KINDS.every(
    (kind) =>
      a.own[kind] === b.own[kind] &&
      a.goal.includes(kind) === b.goal.includes(kind),
  );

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

/** A request waiting on a person here: what the view lists, what its
 *  preview shows, and the answer its asker waits on. */
interface Waiting {
  readonly request: PendingRequest;
  readonly preview: ToolEditContent | undefined;
  readonly answer: Deferred.Deferred<RequestDecision>;
}

/** The session's approvals over its view, its record door and its
 *  config. `listed` is told the requests waiting here, whole, each time one
 *  starts or stops waiting: what the session's view lists. */
export const sessionApprovals = (
  listed: (requests: readonly PendingRequest[]) => void,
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
        (kind) => resolveBypass(line, kind) !== null,
        request.answeredBy,
      );
    };
    // In the order they were asked; each one leaves as its asker stops
    // waiting.
    const waiting = new Map<string, Waiting>();
    const forRun = (runId: RunId, requestId: string) => {
      const held = waiting.get(requestId);
      return held?.request.runId === runId ? held : undefined;
    };
    const list = () =>
      listed([...waiting.values()].map(({ request }) => request));
    // An answered request stops waiting in the same step, before its asker
    // wakes: nothing lists or answers it twice.
    const answer: SessionApprovals['answer'] = (runId, requestId, decision) => {
      const held = forRun(runId, requestId);
      if (held === undefined) return false;
      waiting.delete(requestId);
      list();
      return Deferred.doneUnsafe(held.answer, Exit.succeed(decision));
    };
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
            Effect.tap(() =>
              Effect.sync(() => {
                for (const { request } of waiting.values())
                  if (request.requestId !== except && granted(request))
                    answer(request.runId, request.requestId, {
                      action: 'approve',
                    });
              }),
            ),
          );
      },
      ask: (request, preview) =>
        Effect.acquireUseRelease(
          // Listed in the same step that reads the grants: one recorded
          // since the asker read the policy answers it, unlisted.
          Effect.sync((): Waiting | null => {
            if (granted(request)) return null;
            // A restarted call may ask again under the same call id.
            // An answer from the previous window must reach only its own request.
            const held: Waiting = {
              request: { ...request, requestId: crypto.randomUUID() },
              preview,
              answer: Deferred.makeUnsafe<RequestDecision>(),
            };
            waiting.set(held.request.requestId, held);
            list();
            return held;
          }),
          (held) =>
            held === null
              ? Effect.succeed<RequestDecision>({ action: 'approve' })
              : Deferred.await(held.answer),
          (held) =>
            Effect.sync(() => {
              // An asker that stops unanswered leaves here.
              if (held && waiting.delete(held.request.requestId)) list();
            }),
        ),
      waiting: (runId, requestId) => {
        const held = forRun(runId, requestId);
        return held === undefined
          ? undefined
          : { request: held.request, preview: held.preview };
      },
      answer,
    };
  });

/** The human values a run's ancestry gives it, as grants of its own: what a
 *  run keeps when its edge goes, or a conversation's next round starts
 *  with. A goal's grant is not carried: it ends with its goal. */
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
      if (value !== undefined && value !== 'parent') own[kind] ??= value;
    }
  }
  return { own, goal: [], ...(limit !== undefined && { limit }) };
}

/** A human's value for some kinds of one run: it supersedes the run's goal
 *  grant of those kinds. */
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
    goal: Arr.difference(grants.goal, kinds),
  });

/** Exactly the kinds a run's autonomous goal grants it; empty ends the
 *  grant, leaving what a human decided standing. */
export const goalGrant =
  (kinds: readonly ApprovalBypassKind[]) =>
  (grants: ApprovalGrants): ApprovalGrants => ({ ...grants, goal: kinds });
