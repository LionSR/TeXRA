/**
 * The session's approvals: a run's grants, and how a request's session
 * write fails it.
 *
 * A run's grants have one owner, its `approval.policy` rows: a change is an
 * awaited commit of the run's next grants, read back from the rows, never a
 * value held here and published after. What a run's prompts bypass is read
 * from the session view on every check (`resolveBypass`), its own grants
 * first and then its ancestry's while the parent edge stands, so a toggle on
 * a parent reaches every descendant without a row of theirs. One value per
 * session, served as its `Approvals`.
 */
import { Array as Arr, Effect, SubscriptionRef } from 'effect';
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
  grantSource,
} from '@shared/approvalBypassKind';
import type { ApprovalPolicy } from '@shared/approvalPolicy';
import { grantAnswering, type RunId } from '@shared/schemas';
import {
  Unavailable,
  type RequestError,
  type RuntimeCommand,
} from '@shared/session/runtimeRequest';
import type { SessionApprovals } from '@shared/session/sessionApprovals';
import type { SessionRowDraft } from '@shared/schemas';
import { Settings } from '@shared/config/settings';
import { ancestryRows } from './runRelation';
import { descendantRuns, type SessionView } from '@shared/session/sessionView';
import {
  Approvals,
  runStateAppend,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { APPROVAL_POLICY_SETTING } from '@shared/state/stateSettings';

/**
 * A run's grants once it activates again, or null when they stand as
 * recorded. A goal's grant does not outlive the activation that armed it:
 * the run's own goal ends, and a kind an ancestor's goal grants it is marked
 * `parent`, derived rather than chosen: the run follows its ancestry's human
 * values for it, live, and no longer that goal, which is not this
 * activation's either.
 */
function afterActivation(
  source: ApprovalGrantSource,
  runId: RunId,
  recorded: ApprovalGrants,
): ApprovalGrants | null {
  const pinned = APPROVAL_BYPASS_KINDS.filter(
    (kind) =>
      !recorded.goal.includes(kind) &&
      resolveBypass(source, runId, kind) === 'goal',
  );
  if (recorded.goal.length === 0 && pinned.length === 0) return null;
  const own = { ...recorded.own };
  for (const kind of pinned) own[kind] = 'parent';
  return { ...recorded, own, goal: [] };
}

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

/** Whether `grants` turn `kind`'s bypass on by the run's own value or its
 *  goal's; a kind that follows the ancestry is read live, not here. */
const grantsOn = (grants: ApprovalGrants, kind: ApprovalBypassKind): boolean =>
  grants.own[kind] === 'on' || grants.goal.includes(kind);

/**
 * The approval of every open request a grant `next` of `runId` turns on
 * covers: the run's own, and those of the descendants whose edge stands
 * and whose grants follow its (`resolveBypass` over the grants as they
 * will be once `next` is recorded); decided in the transaction that
 * records the grant, so a person who answers "approve and stop asking"
 * answers what waits behind it too, down the tree. A request is covered
 * by the grant that answers it as it opens (its `answeredBy`), so a grant
 * answers a waiting request exactly when it would have approved it at
 * open; one only a person answers is left as it is.
 */
const approvalsUnder = Effect.fn('approvalsUnder')(function* (
  log: Pick<SessionLogShape, 'runRows' | 'facts'>,
  view: SessionView,
  runId: RunId,
  recorded: ApprovalGrants,
  next: ApprovalGrants,
  /** The request the same batch decides on its own. */
  except?: string,
) {
  const turnedOn = APPROVAL_BYPASS_KINDS.filter(
    (kind) => grantsOn(next, kind) && !grantsOn(recorded, kind),
  );
  if (turnedOn.length === 0) return [];
  // The run and its descendants, by their standing parent edges.
  const reached = new Set([
    runId,
    ...descendantRuns(view, runId, { includeRoot: false }),
  ]);
  // The grants as they will be once `next` is recorded, over each reached
  // run's committed grants, not the view's, which can lag a grant a run
  // turned off a moment ago.
  const runs = new Map(view.runs);
  for (const id of reached) {
    const grants = id === runId ? next : (yield* log.facts(id))?.grants;
    const run = runs.get(id);
    if (grants != null && run !== undefined) runs.set(id, { ...run, grants });
  }
  const after: ApprovalGrantSource = { runs };
  const rows = yield* Effect.forEach(
    reached,
    Effect.fnUntraced(function* (id) {
      const covering = turnedOn.filter(
        (kind) => id === runId || resolveBypass(after, id, kind) !== null,
      );
      if (covering.length === 0) return [];
      const { requests } = yield* log.runRows(id, 'requests');
      return Object.entries(requests).flatMap(
        ([requestId, request]): SessionRowDraft[] =>
          request.decided === null &&
          !(id === runId && requestId === except) &&
          grantAnswering((kind) => covering.includes(kind), request.answeredBy)
            ? [
                {
                  type: 'request.decided',
                  aggregateId: id,
                  requestId,
                  decision: { action: 'approve' },
                },
              ]
            : [],
      );
    }),
  );
  return rows.flat();
});

/** The rows a change of `runId`'s grants writes: none when `edit` leaves
 *  them as recorded; else the `approval.policy` row and the approvals it
 *  answers ({@link approvalsUnder}). Read under the transaction's lock. */
const grantRows = Effect.fn('grantRows')(function* (
  log: Pick<SessionLogShape, 'runRows' | 'facts'>,
  view: SessionView,
  runId: RunId,
  edit: (grants: ApprovalGrants) => ApprovalGrants,
  except?: string,
) {
  const recorded = (yield* log.facts(runId))?.grants ?? NO_APPROVAL_GRANTS;
  const next = edit(recorded);
  if (sameGrants(recorded, next)) return [];
  return [
    policyRow(runId, next),
    ...(yield* approvalsUnder(log, view, runId, recorded, next, except)),
  ];
});

/** A run's policy: the project's (`project`), narrowed by the strictest
 *  launch limit on its ancestry; without a run, the project's. */
export function runPolicy(
  project: ApprovalPolicy,
  source: ApprovalGrantSource,
  runId: RunId | undefined,
): ApprovalPolicy {
  const limit = runId === undefined ? undefined : policyLimit(source, runId);
  return limit ?? project;
}

/** The launch limit on a run's ancestry while its edges stand, or
 *  undefined when no launch narrowed it. */
function policyLimit(
  source: ApprovalGrantSource,
  runId: RunId,
): ApprovalPolicyLimit | undefined {
  for (const grants of ancestry(source, runId))
    if (grants?.limit !== undefined) return grants.limit;
  return undefined;
}

/** The session's approvals over its view, its record door and its
 *  config. */
export const sessionApprovals: Effect.Effect<
  SessionApprovals,
  never,
  SessionViewAccess | SessionLog | SessionRoots
> = Effect.gen(function* () {
  const { ref } = yield* SessionViewAccess;
  const log = yield* SessionLog;
  const roots = yield* SessionRoots;
  const view = () => SubscriptionRef.getUnsafe(ref);
  const bypass: SessionApprovals['bypass'] = (runId, kind) =>
    resolveBypass(view(), runId, kind);
  return {
    bypass,
    policy: (runId) =>
      runPolicy(
        Settings.getConfig(roots.config, APPROVAL_POLICY_SETTING),
        view(),
        runId,
      ),
    activationRows: Effect.fn('activationRows')(function* (runId) {
      const source = grantSource(
        yield* ancestryRows((id) => log.facts(id), runId),
      );
      const next = afterActivation(
        source,
        runId,
        source.runs.get(runId)?.grants ?? NO_APPROVAL_GRANTS,
      );
      return next === null ? [] : [policyRow(runId, next)];
    }),
    change: (runId, edit, except) => {
      // The view has applied every change by the time it returns, so a
      // change the view already shows writes nothing.
      const shown = view().runs.get(runId)?.grants;
      if (shown !== undefined && sameGrants(shown, edit(shown)))
        return Effect.void;
      return log.transact((tx) =>
        Effect.gen(function* () {
          const rows = yield* grantRows(log, view(), runId, edit, except);
          if (rows.length > 0) yield* runStateAppend(tx.append)(rows);
        }),
      );
    },
    decideUnder: (runId, requestId, decision, edit) =>
      log.transact((tx) =>
        Effect.gen(function* () {
          const aggregateId = runId;
          const { requests } = yield* log.runRows(aggregateId, 'requests');
          const open = requests[requestId]?.decided === null;
          const all: readonly SessionRowDraft[] = [
            ...(open
              ? [
                  {
                    type: 'request.decided' as const,
                    aggregateId,
                    requestId,
                    decision,
                  },
                ]
              : []),
            ...(yield* grantRows(log, view(), runId, edit, requestId)),
          ];
          if (all.length > 0) yield* runStateAppend(tx.append)(all);
          return open;
        }),
      ),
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
  for (const kind of APPROVAL_BYPASS_KINDS) {
    for (const grants of ancestry(source, runId)) {
      const value = grants?.own[kind];
      if (value === undefined || value === 'parent') continue;
      own[kind] = value;
      break;
    }
  }
  const limit = policyLimit(source, runId);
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

/** How a session write the request made fails it: an `Unavailable` that
 *  says what was not written (`unwritten`) and why, a closed run's included. */
export const writeRejection =
  (runId: RunId, unwritten: string) =>
  (cause: Error): RequestError =>
    new Unavailable({ runId, reason: `${unwritten}: ${cause.message}` });

type PolicyChange = Extract<RuntimeCommand, { kind: 'policy.set' }>['change'];

/** Whether `change` only narrows a run (a bypass off, a lower limit): open
 *  on any run, live or not, where a widening needs a working run's `grant`. */
export const narrows = (change: PolicyChange): boolean =>
  change.field === 'limit' || !change.enabled;

/** The edit a policy change makes to a run's grants: a limit only lowers;
 *  the delegated-work grant covers the command and edit grants too. */
export const policyEdit = (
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
 * row is durable, then `decide`, the decision it came with. Turning a bypass
 * on approves what else waits behind it in the grant's own transaction
 * (`approvalsUnder`).
 */
export function setPolicy<A, R>(
  change: PolicyChange,
  decide: Effect.Effect<A, RequestError, R>,
  /** A request of the run the grant leaves to its own decision
   *  (`SessionApprovals.change`). */
  except?: string,
): Effect.Effect<A, RequestError, R | Approvals> {
  return Approvals.use((approvals) =>
    approvals.change(change.runId, policyEdit(change), except),
  ).pipe(
    Effect.mapError(
      writeRejection(change.runId, 'The approval change could not be saved'),
    ),
    Effect.andThen(decide),
  );
}
