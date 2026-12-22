/**
 * The approvals a run can stand granted, and how its own grants and its
 * ancestry's resolve.
 */
import { HashMap, Option, Schema } from 'effect';

import type { RunId } from './schemas/identifiers';

/** The kinds of approval a run can stand granted: shell commands, tool
 *  edits, and `all`, which answers every request a grant can answer: those
 *  two, a delegation, a call of any other tool that asks. A question, a
 *  hook's ask and trust in native code are a person's. Rows store these
 *  names. */
export const APPROVAL_BYPASS_KINDS = Object.freeze([
  'bash',
  'toolEdit',
  'all',
] as const);

/** One of {@link APPROVAL_BYPASS_KINDS}. */
export type ApprovalBypassKind = (typeof APPROVAL_BYPASS_KINDS)[number];

/** The policy a launch can narrow a run to: Ask, the one below Auto-approve. */
export const ApprovalPolicyLimitSchema = Schema.Literal('ask');
export type ApprovalPolicyLimit = typeof ApprovalPolicyLimitSchema.Type;

/** What a launch asks of its run's approvals: Auto-approve (its run starts
 *  with every bypass on, recorded on the run, never on the project), or
 *  Ask, which it narrows the run to. Absent, the run follows the project's. */
export const LaunchApprovalSchema = Schema.Literals(['autoApprove', 'ask']);
/** What a launch asks of its run's approvals ({@link LaunchApprovalSchema}). */
export type LaunchApproval = typeof LaunchApprovalSchema.Type;

/**
 * A run's own approval grants, the one record of them (its latest
 * `approval.policy` row, else its `run.start`): what the run itself
 * decided, never what it inherits. A kind the run decides nothing about
 * defers to its parent's grants while the edge stands, which is read off
 * the rows (`resolveBypass`), never stored here.
 */
export const ApprovalGrantsSchema = Schema.Struct({
  /** A person's `on` or `off` per kind. */
  own: Schema.Record(
    Schema.Literals(APPROVAL_BYPASS_KINDS),
    Schema.optionalKey(Schema.Literals(['on', 'off'])),
  ),
  /** The most permissive policy the run and its descendants run under: a
   *  launch that asked for a stricter policy than the project's narrows it
   *  for this run only, never widened (`policyLimit`). */
  limit: Schema.optional(ApprovalPolicyLimitSchema),
});
/** A run's own approval grants ({@link ApprovalGrantsSchema}). */
export type ApprovalGrants = typeof ApprovalGrantsSchema.Type;

/** One lookup per run, nearest first. Stop at a missing parent or a
 *  cycle. A reader deciding several kinds can keep the resulting line. */
export function* ancestry(
  source: ApprovalGrantSource,
  runId: RunId | undefined,
): Generator<ApprovalGrants> {
  const seen = new Set<RunId>();
  let id: RunId | null | undefined = runId;
  while (id != null && !seen.has(id)) {
    const run: HashMap.HashMap.Value<typeof source.runs> | undefined =
      Option.getOrUndefined(HashMap.get(source.runs, id));
    if (!run) return;
    seen.add(id);
    yield run.grants;
    id = run.parentId;
  }
}

/** No grants of its own: every kind defers to the run's ancestry. */
export const NO_APPROVAL_GRANTS: ApprovalGrants = Object.freeze({
  own: Object.freeze({}),
});

/** The grants of a run whose own cannot be read: every kind off, whatever
 *  its ancestry grants, under Ask. */
export const STRICTEST_GRANTS: ApprovalGrants = Object.freeze({
  own: Object.freeze({ bash: 'off', toolEdit: 'off', all: 'off' }),
  limit: 'ask',
});

/** A run and the parent edge along which it inherits approval grants. */
export interface ApprovalGrantSource {
  readonly runs: HashMap.HashMap<
    RunId,
    {
      readonly parentId: RunId | null;
      readonly grants: ApprovalGrants;
    }
  >;
}

/**
 * Whether one kind's prompts are bypassed for a run: the value of the nearest
 * run in its ancestry (itself first) that decides the kind. The one reading
 * of the grants, for enforcement and every surface.
 */
export function resolveBypass(
  line: Iterable<ApprovalGrants>,
  kind: ApprovalBypassKind,
): boolean {
  for (const grants of line) {
    const own = grants.own[kind];
    if (own !== undefined) return own === 'on';
  }
  return false;
}

/** Every kind's bypass for one run, as surfaces show it. */
export function runBypasses(
  source: ApprovalGrantSource,
  runId: RunId,
): Readonly<Record<ApprovalBypassKind, boolean>> {
  const line = [...ancestry(source, runId)];
  return {
    bash: resolveBypass(line, 'bash'),
    toolEdit: resolveBypass(line, 'toolEdit'),
    all: resolveBypass(line, 'all'),
  };
}
