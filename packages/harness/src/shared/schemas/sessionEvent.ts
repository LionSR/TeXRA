/**
 * The durable session events every process applies to its `SessionView`.
 * The other view inputs, which never carry a seq, are in
 * `sessionViewInput.ts`.
 *
 * Every durable case rides one envelope: the aggregate it belongs to, its
 * per-aggregate `seq`, the store-local `commit` cursor and the publish clock;
 * its durable identity is its aggregate's `uid` and its `seq`. The cases mirror
 * the trace (`AgentEvent`) shapes field for field where the session view reads
 * them, so a publisher translates by naming fields.
 *
 * One run owns one aggregate, `('run', runId)`:
 * display rows and the run's private records land on the same aggregate, and
 * whether a row reaches a renderer is a property of its type
 * (`isDisplayRow`), not of a second aggregate.
 *
 * Layering: this module lives under `packages/harness/src/shared/schemas` so
 * the view update and the transport stay free of `@agent/*`. Nothing checks
 * that edge; `shared/` imports no `@agent/*` module by convention.
 */
import { absurd, Schema, Struct, Tuple } from 'effect';

import { ApprovalGrantsSchema } from '@shared/approvalBypassKind';
import { RunIdSchema, type RunId } from './identifiers';
import { listingTypeOf } from './rowVersions';
import {
  RunEndRowSchema,
  RunRecordFieldsSchema,
  ProcessExitSchema,
  RunStopReasonSchema,
} from './runRecords';
import { FollowUpDispositionSchema, FollowUpRequestSchema } from './followUp';
import {
  AnsweredBySchema,
  RequestPayloadSchema,
  RequestDecisionSchema,
} from './request';
import { RunIdentitySchema } from './runIdentity';
import { RunBindingSchema } from './runInput';
import { NormalizedUsageSchema, type TokenUsageStats } from './usage';
import {
  RunPositionPayloadSchema,
  ContextEditPayloadSchema,
  ModelMessagePayloadSchema,
  ScriptCallPayloadSchema,
  ToolIntentPayloadSchema,
  ToolResultPayloadSchema,
} from './runHistoryEvent';
import { ContextBlobSchema, ToolsOfferedPayloadSchema } from './offeredTools';
import { HookOutcomePayloadSchema } from './hookOutcome';
import { CardStageIdSchema, TraceRowFieldsSchema } from './traceEvent';
import {
  NonNegativeIntSchema,
  PositiveFiniteSchema,
  PositiveIntSchema,
} from './nonNegativeInt';
import { ToolFactSchema } from './toolResult';

/** Per-aggregate append order; `run.start` is seq 1 of its run. Dense from
 *  1, assigned by the substrate's publisher and by nothing else. */
const SeqSchema = PositiveIntSchema;

/** The session-wide insert ordinal a replay follows; zero is "before the
 *  first commit", the cursor an empty view starts from. Local: no row
 *  stores one. */
export const CommitOrdinalSchema = NonNegativeIntSchema;
/** A position in the session's commit order ({@link CommitOrdinalSchema}). */
export type CommitOrdinal = typeof CommitOrdinalSchema.Type;

/**
 * The envelope every durable case rides, in the event table's own columns.
 * Every row's aggregate is its run. `at` is the publish clock,
 * informational only; ordering is `seq` within an aggregate and `commit`
 * across them.
 */
const envelope = {
  seq: SeqSchema,
  commit: CommitOrdinalSchema,
  /** The publish clock in whole milliseconds: the store keeps it in an
   *  `INTEGER` column of a `STRICT` table, so the vocabulary states that
   *  rule here and the substrate restates it nowhere. */
  at: Schema.Int,
};

function durable<T extends string, const F extends Schema.Struct.Fields>(
  type: T,
  fields: F,
) {
  return Schema.Struct({
    aggregateId: RunIdSchema,
    type: Schema.Literal(type),
    ...fields,
  });
}

type TranscriptFields = Schema.Struct.Fields & {
  readonly type: Schema.Literal<string>;
};
type RunAggregateField = {
  readonly aggregateId: typeof RunIdSchema;
};
/** A transcript case (`traceEvent.ts`) as a durable row on its run's
 *  aggregate. */
interface OnRunAggregate extends Struct.Lambda {
  <F extends TranscriptFields>(
    schema: Schema.Struct<F>,
  ): Schema.Struct<Struct.Assign<F, RunAggregateField>>;
  readonly '~lambda.out': this['~lambda.in'] extends Schema.Struct<
    infer F extends TranscriptFields
  >
    ? Schema.Struct<Struct.Assign<F, RunAggregateField>>
    : never;
}
const onRunAggregate = Struct.lambda<OnRunAggregate>((schema) =>
  schema.mapFields(
    Struct.assign({
      aggregateId: RunIdSchema,
    }),
  ),
);

/**
 * The parent edge: the whole of it. `id` is the
 * launching run; `uid` is that run's incarnation, stamped by the database
 * inside the child's creation transaction so a logical id a retry reuses
 * can never redirect the child to a later incarnation of its parent. Any other spelling of the edge is `parent !== null`, computed from
 * the session view or the handle.
 */
const RunParentSchema = Schema.Struct({
  id: RunIdSchema,
  uid: Schema.String.check(Schema.isUUID()),
  /** The parent's tool call that launched this run (an `agent` call's
   *  child, a background `script` run), which owns it until it detaches,
   *  with its tool card (`logId`: a provider may reuse a call id, never a
   *  card); null for a child no call launched. `awaited`: the call reads
   *  the child's end itself, so the end delivers nothing to the parent's
   *  input; a background child's end is queued on it. */
  call: Schema.NullOr(
    Schema.Struct({
      callId: Schema.NonEmptyString,
      card: Schema.NonEmptyString,
      awaited: Schema.Boolean,
    }),
  ),
});
export type RunParent = typeof RunParentSchema.Type;

/**
 * Where a run's history came from, when not from its own launch: a fork
 * copies the model view of run `from` at its finished `seq` `at`. Resume is
 * not a provenance; it is the same run.
 */
const RunProvenanceSchema = Schema.Struct({
  from: RunParentSchema.mapFields(Struct.pick(['id', 'uid'])),
  at: PositiveIntSchema,
});
export type RunProvenance = typeof RunProvenanceSchema.Type;

/** A spend cap: the amount in USD at which a run and every run under it
 *  are stopped. */
export const SpendCapUsdSchema = PositiveFiniteSchema;

/**
 * Per-run launch facts. Existence fact: a run exists iff its `run.start`
 * exists, once per incarnation, seq 1 of its aggregate; the
 * aggregate's logical id is the run id, so the row carries no second copy of
 * it, and its working directory is its `run.config`'s. `identity` and
 * `takesFollowUps` are explicit on every run: the
 * launcher knows them for an agent, a process, and a script alike,
 * and the session view reads them verbatim and derives nothing. The
 * initial approval-policy snapshot rides here rather than as its own event:
 * under the latest-of-type rule a run never edited would
 * otherwise have no policy entry, and on the payload it is atomic with the
 * run's existence.
 */
const RunStartEventSchema = durable('run.start', {
  identity: RunIdentitySchema,
  /** Whether the run takes a message (a person's or a parent's) as its
   *  next cycle: a process run and a headless one-shot root take none. */
  takesFollowUps: Schema.Boolean,
  /** The launching run with its creation coordinate; null for a root. */
  parent: Schema.NullOr(RunParentSchema),
  /** Null for a run that starts fresh. */
  provenance: Schema.NullOr(RunProvenanceSchema),
  /** The run's approval grants at launch, from the session's single
   *  authority. The name is `grants`, the fact it holds: the project's
   *  `approvalPolicy` setting is a separate owner. */
  grants: ApprovalGrantsSchema,
  /** The spend in USD at which the run is stopped, with every run under
   *  it (`treeUsage`); null for a run with no cap. A fact of the run for
   *  its whole life: a resume continues under it. */
  maxCostUsd: Schema.NullOr(SpendCapUsdSchema),
});

/** The run directories to remove with this lifecycle, derived by the database. */
const RunRemovedEventSchema = durable('run.removed', {
  runIds: Schema.Array(RunIdSchema),
});

/** A launcher names the parent; the database stamps its creation commit. */
const RunStartDraftSchema = RunStartEventSchema.mapFields(
  Struct.omit(['parent']),
).mapFields(
  Struct.assign({
    parent: Schema.NullOr(RunParentSchema.mapFields(Struct.omit(['uid']))),
  }),
);
const RunRemovedDraftSchema = RunRemovedEventSchema.mapFields(
  Struct.omit(['runIds']),
);

/** A row of a plugin's own kind (`Plugin.factKinds`) about its run: core
 *  folds `value` latest per (plugin, kind) into `RunView.facts` and never
 *  reads it; the plugin decodes it. */
const PluginFactDraftSchema = durable('plugin.fact', ToolFactSchema.fields);

/**
 * The durable cases every renderer reads. This is the one declaration of the
 * run vocabulary: the trace's `AgentEvent` (`shared/session/agentEvent.ts`) is
 * derived from these cases, minus the aggregate qualification. Session-scoped
 * cases carry the session facts with the payload flattened. `run.removed` is
 * the deletion marker: the last row of its aggregate, final.
 */
const DisplayRowDraftSchema = Schema.Union([
  /** Every activation of a run, the first launch and each resume;
   *  `run.start` is the creation fact and happens once. */
  durable('run.activate', {}),
  /** What the run runs with: the newest row's model and `binding` hold. */
  durable('run.config', {
    config: RunRecordFieldsSchema,
    binding: Schema.optional(RunBindingSchema),
  }),
  /**
   * A stop asked of the run, and why: a person's, or the call that
   * awaited it letting go. Committed before the run's fiber is interrupted, so the end
   * that follows reads the reason here; a run with no fiber here ends in
   * the same batch. The one row every reader of "why it stopped" reads.
   */
  durable('run.stop', { reason: RunStopReasonSchema }),
  /**
   * The terminal fact: outcome, the classified error behind a failure, and
   * a tool-use run's reply (usage and output files have their own rows).
   * Written once per lifecycle, by the storage finalizer, after the run's
   * last transcript row; the view reads the run's outcome from it and from
   * nothing else.
   */
  durable('run.end', RunEndRowSchema.fields),
  /** A run's title, and who gave it: the model's summary, or the user's
   *  rename, which a later model title does not replace. `usage` is the
   *  priced helper request that wrote a model's summary, part of the run's
   *  spend; absent when no request was priced (a rename, a launch's label,
   *  a fork's copy). */
  durable('run.description', {
    description: Schema.String,
    by: Schema.Literals(['model', 'user']),
    usage: Schema.optional(NormalizedUsageSchema),
  }),
  /** Input a run has not taken yet, whole, so a crash loses nothing;
   *  `followUpId` is the producer's delivery id or minted. Pending is
   *  queued without consumed. */
  durable('followup.queued', {
    followUpId: Schema.NonEmptyString,
    ...FollowUpRequestSchema.fields,
  }),
  /** The follow-up left the queue, in the batch of the rows that took it,
   *  and why (`disposition`: part of a turn's message, answered, applied,
   *  or dropped with its reason): never delivered twice. */
  durable('followup.consumed', {
    followUpId: Schema.NonEmptyString,
    disposition: FollowUpDispositionSchema,
  }),
  /** A run asking a person: what the UI shows, never host handles, and
   *  who answers it (`answeredBy`). Pending is opened without decided. */
  durable('request.opened', {
    requestId: Schema.NonEmptyString,
    payload: RequestPayloadSchema,
    answeredBy: AnsweredBySchema,
  }),
  /**
   * The answer, whatever surface gave it and whatever its provenance. The
   * decision is the durable recovery fact: a model retry (the `failed`
   * row that asks) reads its consent off this row, never off a snapshot
   * alone, and an automatic close names its cause here.
   */
  durable('request.decided', {
    requestId: Schema.NonEmptyString,
    decision: RequestDecisionSchema,
  }),
  durable('approval.policy', { snapshot: ApprovalGrantsSchema }),
  /**
   * The loop's position: `at`, and its coordinates. The one run-history row
   * renderers read: the session view derives the live phase from it (`waiting`
   * waits the run, any other position is running) and `RunView.position`
   * carries its coordinates; its five siblings below are run-history-private.
   */
  durable('run.position', { payload: RunPositionPayloadSchema }),
  ...TraceRowFieldsSchema.mapMembers(Tuple.map(onRunAggregate)).members,
]);
/** Every display case: the lifecycle pair (`run.start`, `run.removed`) and
 *  the rows between them. */
const DisplaySessionEventDraftSchema = Schema.Union([
  RunStartDraftSchema,
  RunRemovedDraftSchema,
  PluginFactDraftSchema,
  ...DisplayRowDraftSchema.members,
]);
/** The run's private records, read by the runtime and never by a renderer
 *  (`isDisplayRow`). `followup.closed`: its input is closed until it
 *  activates again. */
const RunRecordEventDraftSchema = Schema.Union([
  durable('run.report', { report: Schema.NullOr(Schema.String) }),
  /** How a process run's command exited, written with its end; a stop
   *  writes none (the interruption is the fact). */
  durable('process.exit', ProcessExitSchema.fields),
  durable('followup.closed', {}),
]);
/**
 * The run history's private rows: the byte-exact conversation and the loop's
 * durable state (its hooks' outcomes included), read by `applyRunRows`
 * through `RunHistory`. None reaches a renderer: a display read shows a
 * call's `tool.intent` and `tool.result` as its tool card and a priced row
 * as a `usage` row, never the row itself.
 */
const RunHistoryEventDraftSchema = Schema.Union([
  durable('model.message', { payload: ModelMessagePayloadSchema }),
  durable('context.edit', { payload: ContextEditPayloadSchema }),
  /** A call's body starts; under a script's stage, its card's (`stageId`). */
  durable('tool.intent', {
    stageId: CardStageIdSchema,
    payload: ToolIntentPayloadSchema,
  }),
  /** A call a script issued, with its arguments: committed with its intent. */
  durable('script.call', { payload: ScriptCallPayloadSchema }),
  durable('tool.result', {
    stageId: CardStageIdSchema,
    payload: ToolResultPayloadSchema,
  }),
  durable('tools.offered', { payload: ToolsOfferedPayloadSchema }),
  durable('context.blob', { payload: ContextBlobSchema }),
  durable('hook.outcome', { payload: HookOutcomePayloadSchema }),
]);
export const SessionRowDraftSchema = Schema.Union([
  ...DisplaySessionEventDraftSchema.members,
  ...RunRecordEventDraftSchema.members,
  ...RunHistoryEventDraftSchema.members,
]);
/** Every member of a draft union with the envelope columns added. */
const withEnvelope = Tuple.map(Schema.fieldsAssign(envelope));
/** A displayable row as read from the store: a display case with its
 *  envelope columns. */
export const DisplayRowSchema = Schema.Union([
  RunStartEventSchema.mapFields(Struct.assign(envelope)),
  RunRemovedEventSchema.mapFields(Struct.assign(envelope)),
  /** As read: `unavailable` says why this process leaves `value` as
   *  written, uninterpreted (`unavailableFactReason`); never stored. */
  PluginFactDraftSchema.mapFields(
    Struct.assign({ ...envelope, unavailable: Schema.optional(Schema.String) }),
  ),
  ...DisplayRowDraftSchema.mapMembers(withEnvelope).members,
]);
/** A displayable row as read ({@link DisplayRowSchema}). */
export type DisplayRow = typeof DisplayRowSchema.Type;
export const SessionRowSchema = Schema.Union([
  ...DisplayRowSchema.members,
  ...RunRecordEventDraftSchema.mapMembers(withEnvelope).members,
  ...RunHistoryEventDraftSchema.mapMembers(withEnvelope).members,
]);
/** Any row of the session's event table, with its envelope. */
export type SessionRow = typeof SessionRowSchema.Type;

/**
 * What a job appends (`Append`): the body plus the aggregate it lives on.
 * The store stamps the rest of the envelope (`seq`, `commit`, `at`) as it
 * appends; no caller passes them. Parsing a draft removes caller-supplied
 * envelope fields before storage.
 */
export type SessionRowDraft = typeof SessionRowDraftSchema.Type;

/** Aggregate identities introduced by a fact and its declared lifecycle
 *  edges ({@link edgesOf}): its own and the parent it names. */
export function referencedAggregates(event: SessionRow): RunId[] {
  const { parent } = edgesOf(event);
  const ids = [event.aggregateId];
  if (parent !== null) ids.push(parent);
  return ids;
}

/**
 * The aggregate-graph edges one draft declares, applied by the store in the
 * transaction that appends it: the parent a `run.start` stamps and the
 * closure a deletion marker makes.
 * {@link referencedAggregates} reads them off committed rows too.
 * Every kind has a case, so a new kind does not compile until its edges are
 * decided here.
 */
interface AggregateEdges {
  readonly parent: RunId | null;
  readonly closes: boolean;
}

export function edgesOf(draft: SessionRowDraft): AggregateEdges {
  switch (draft.type) {
    case 'run.start':
      return {
        parent: draft.parent && draft.parent.id,
        closes: false,
      };
    case 'run.removed':
      return { parent: null, closes: true };
    case 'run.activate':
    case 'run.config':
    case 'run.stop':
    case 'run.end':
    case 'run.description':
    case 'followup.queued':
    case 'followup.consumed':
    case 'request.opened':
    case 'request.decided':
    case 'approval.policy':
    case 'run.position':
    case 'log':
    case 'tool.start':
    case 'tool.end':
    case 'usage':
    case 'context.state':
    case 'stream.start':
    case 'stream.end':
    case 'response.finalized':
    case 'process.output':
    case 'run.report':
    case 'process.exit':
    case 'followup.closed':
    case 'model.message':
    case 'context.edit':
    case 'tool.intent':
    case 'script.call':
    case 'tool.result':
    case 'tools.offered':
    case 'context.blob':
    case 'hook.outcome':
    case 'plugin.fact':
      return { parent: null, closes: false };
  }
}

/**
 * The key one row is listed under: the store keeps the newest row of each
 * key per aggregate (`listing_entry`), and the session view applies a row
 * only when it is newer than the last one it applied under the same key. A
 * cold read delivers nothing but those newest rows, so every fact the view
 * shows from a listed row must be the newest row of some key:
 *
 * - a request and a queued follow-up are keys of their own, by id
 *   ({@link pendingKeyOf}): one closing never hides another still open;
 * - a `run.position` is keyed by where it stands (`at`): the newest wait is
 *   the point a fork cuts at and the newest turn start times the turn, and
 *   neither is the newest position once a later turn runs;
 * - a plugin fact by its plugin and kind, a title by who gave it.
 */
export function listingKeyOf(event: SessionRow): string | null {
  const pending = pendingKeyOf(event);
  if (pending !== null) return pending.key;
  // A run's spend: the listing returns its total at its newest priced row,
  // so one key per run orders every read's turns by commit.
  if (event.type === 'usage') return 'usage';
  const type = listingTypeOf(event);
  if (type === null) return null;
  if (event.type === 'plugin.fact')
    return `${type}/${event.plugin}/${event.kind}`;
  // Both a run's latest model title and its latest user title are kept:
  // the view lets the user's win.
  if (event.type === 'run.description') return `${type}/${event.by}`;
  if (event.type === 'run.position') return `${type}/${event.payload.at}`;
  return type;
}

/**
 * The listing key of an open request or a queued follow-up, and whether
 * the row opens it: the store drops the key when its pair closes it.
 */
export function pendingKeyOf(
  event: SessionRow,
): { readonly key: string; readonly open: boolean } | null {
  const open =
    event.type === 'request.opened' || event.type === 'followup.queued';
  switch (event.type) {
    case 'request.opened':
    case 'request.decided':
      return { key: `request/${event.requestId}`, open };
    case 'followup.queued':
    case 'followup.consumed':
      return { key: `followup/${event.followUpId}`, open };
    default:
      return null;
  }
}

/** The kinds of row a model call's spend is recorded on: {@link pricedUsage}
 *  has a case for each, which the compiler checks. */
export const PRICED_ROW_TYPES = Object.freeze([
  'model.message',
  'context.edit',
  'run.description',
] as const);
const PRICED_KINDS: readonly string[] = PRICED_ROW_TYPES;
const isPricedRow = (
  row: SessionRow,
): row is Extract<SessionRow, { type: (typeof PRICED_ROW_TYPES)[number] }> =>
  PRICED_KINDS.includes(row.type);

/** The spend `event` records, the one reading of it for the store's `usage`
 *  projection, the `usage` display row and a run's end: its counts, cost,
 *  route and plan, without the call's surface and response time. None for a
 *  row that records no spend: a `model.message` that is neither a response
 *  nor a failure, a failure the provider did not bill, a title a person
 *  gave. */
export function pricedUsage(event: SessionRow): TokenUsageStats | null {
  if (!isPricedRow(event)) return null;
  let priced;
  switch (event.type) {
    case 'model.message':
      if (event.payload.kind === 'response' || event.payload.kind === 'failed')
        priced = event.payload.usage;
      break;
    case 'context.edit':
      if (event.payload.cause === 'compaction') priced = event.payload.usage;
      break;
    case 'run.description':
      priced = event.usage;
      break;
    default:
      return absurd(event);
  }
  if (priced == null) return null;
  const { provider, responseTimeMs, ...usage } = priced;
  return usage;
}

/** Every `AgentEvent` case but the chunk: each is stored as a row of its run. */
// prettier-ignore
export const TRACE_ROW_TYPES = Object.freeze(['log', 'process.output', 'tool.start', 'tool.end', 'usage', 'context.state', 'stream.start', 'stream.end'] as const satisfies readonly DisplayRow['type'][]);

export const DISPLAY_ROW_TYPES: readonly string[] = Object.freeze(
  DisplaySessionEventDraftSchema.members.map(
    (schema) => schema.fields.type.literal,
  ),
);

/** A run's private records and the profile-state rows never enter display transport. */
export function isDisplayRow(event: SessionRow): event is DisplayRow {
  return DISPLAY_ROW_TYPES.includes(event.type);
}
