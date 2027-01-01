/**
 * The runtime request protocol: one
 * union of the requests a surface issues to its session's runtime and the
 * outcomes the runtime answers with. In process (the TUI, headless) the
 * Effect's own result is the response and no message exists; the envelope
 * and response a bridge posts arrive with that bridge.
 *
 * Case tags are `group.action` throughout, so two groups cannot claim one
 * tag. A run id can be reused after deletion. A sender addressing a task
 * it has already selected also names the store and the creation commit.
 * The union carries the cases the runtime answers today; a lane that routes
 * another retained command adds its case with its handler. A start is not a
 * request: it is `StartRequestSchema`, beside it.
 */
import { Schema, Struct } from 'effect';

import {
  APPROVAL_BYPASS_KINDS,
  ApprovalPolicyLimitSchema,
  LaunchApprovalSchema,
} from '@shared/approvalBypassKind';
import {
  ActivatedSkillsSchema,
  CommitOrdinalSchema,
  AgentConfigSchema,
  PendingRequestSchema,
  RequestDecisionSchema,
  RunIdSchema,
  RunEndSchema,
  StoredMediaSchema,
  RunStopReasonSchema,
  ToolEditContentSchema,
  PositiveIntSchema,
  SpendCapUsdSchema,
} from '@shared/schemas';
import { ProjectRunSchema, ProjectTurnSchema } from './sessionView';

const runScoped = { runId: RunIdSchema };
const taskTarget = ProjectRunSchema.mapFields(
  Struct.pick(['historyId', 'createdAt']),
);
const addressed = {
  ...runScoped,
  /** A task selected in a listing. A bare id addresses its current owner
   *  and can stop a launch before its first row. */
  target: Schema.optional(taskTarget),
};

/** Every command a surface issues to its session's runtime, one case per
 *  `group.action` tag. */
export const RuntimeCommandSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('run.stop'),
    ...addressed,
    reason: RunStopReasonSchema,
  }),
  Schema.Struct({ kind: Schema.Literal('run.delete'), ...addressed }),
  /** One host-observed worker result. A repeated observation of the same
   *  turn delivers once. It never carries user credentials or resumes a
   *  conversation its user stopped. */
  Schema.Struct({
    kind: Schema.Literal('followUp.report'),
    ...runScoped,
    target: taskTarget,
    sender: ProjectTurnSchema,
    output: RunEndSchema.fields.output.mapFields(
      Struct.pick(['response', 'files']),
    ),
  }),
  /** Compact a held run's history at its next request; a run waiting for
   *  input wakes for it. Held in its loop's memory, as a switch is. */
  Schema.Struct({ kind: Schema.Literal('run.compact'), ...runScoped }),
  /** Send the turn a failed model call ended again, on the model, account
   *  and key the settings name now. A run nobody runs here resumes first. */
  Schema.Struct({ kind: Schema.Literal('run.retry'), ...runScoped }),
  /** The user's title for the run: a `run.description` row by the user,
   *  which a later model title does not replace. */
  Schema.Struct({
    kind: Schema.Literal('run.rename'),
    ...runScoped,
    title: Schema.Trim.check(Schema.isMinLength(1)),
  }),
  /**
   * A new task holding this run's conversation up to `at`, the `seq` of a
   * finished position in its history (its latest when absent): answered with
   * the new run's id, which waits for its host to resume it.
   */
  Schema.Struct({
    kind: Schema.Literal('run.fork'),
    ...runScoped,
    at: Schema.optional(PositiveIntSchema),
  }),
  /** Switch a run to `model`. A run held here refuses a model it cannot
   *  take at once, and its loop holds the switch in memory until its next
   *  model call, or applies it at once while it waits for input; a process
   *  that exits first drops it. A run nobody runs here has its `run.config`
   *  written, which its next resume binds. */
  Schema.Struct({
    kind: Schema.Literal('run.model'),
    ...runScoped,
    model: Schema.NonEmptyString,
  }),
  /** Which of `models` the run would refuse to switch to, asked before a
   *  person picks one. Changes nothing, and is answered `modelCheck`. */
  Schema.Struct({
    kind: Schema.Literal('run.modelCheck'),
    ...runScoped,
    models: Schema.Array(Schema.NonEmptyString),
  }),
  /** Rewrite a message the person is writing to the run, by the run's model
   *  over its conversation: answered `draft`. It sends nothing and leaves the
   *  conversation as it is; the request is part of the run's spend. Only a
   *  run whose loop runs here can: a resume would go on with a cut turn. */
  Schema.Struct({
    kind: Schema.Literal('run.rewriteDraft'),
    ...runScoped,
    text: Schema.NonEmptyString,
  }),
  /** A message to the run. Each send queues one message: a caller that
   *  sends again sends a second one. */
  Schema.Struct({
    kind: Schema.Literal('followUp.send'),
    ...addressed,
    text: Schema.NonEmptyString,
    messageSource: AgentConfigSchema.fields.messageSource,
    /** The skills the user activated for this message: the session puts
     *  their instructions before `text`, and the run records them. */
    skills: Schema.optional(ActivatedSkillsSchema),
    /** What the message attaches: a file (a pasted image's), read and
     *  stored once here, or media the store already holds (a fork's). */
    media: Schema.optional(
      Schema.Array(
        Schema.Union([
          Schema.Struct({
            path: Schema.NonEmptyString,
            reference: StoredMediaSchema.fields.reference,
          }),
          StoredMediaSchema,
        ]),
      ),
    ),
    /** `turn`: the run reads the message when its current turn ends, not
     *  at the turn's next model request. Absent: at the next request. */
    holdUntil: Schema.optional(Schema.Literal('turn')),
    /** The provider API-key variables of the sender's environment, as a
     *  start carries them (`StartInput.apiKeys`): what the run resumes
     *  with if this message wakes it. Never stored. */
    apiKeys: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  }),
  /** Take the message `id` out of the run's queue, unread: one a person
   *  sent, or a note the run wrote itself for a later time (`removable` in
   *  `RunView.queuedFollowUps`). */
  Schema.Struct({
    kind: Schema.Literal('followUp.remove'),
    ...runScoped,
    id: Schema.NonEmptyString,
  }),
  /**
   * The one answer to a pending request, naming the request it answers:
   * the decision goes to the call that waits on it in the process that runs
   * the call, and reaches the model as that call's result; nothing of it is
   * stored. A request of a run not running there has nothing to answer and
   * is rejected. `grant` approves for the session: the run's bypass of that
   * kind turns on with the decision, recorded as its `approval.policy` row,
   * never in the decision.
   */
  Schema.Struct({
    kind: Schema.Literal('request.decide'),
    ...runScoped,
    requestId: PendingRequestSchema.fields.requestId,
    decision: RequestDecisionSchema,
    grant: Schema.optional(Schema.Literals(APPROVAL_BYPASS_KINDS)),
  }),
  /** A pending tool edit's content, held with its request while it waits:
   *  answered `preview`, null once the request is no longer pending. */
  Schema.Struct({
    kind: Schema.Literal('request.preview'),
    ...runScoped,
    requestId: PendingRequestSchema.fields.requestId,
  }),
  /** The field-level mutation, not a snapshot: the authority applies it and
   *  publishes the resulting `approval.policy`. */
  Schema.Struct({
    kind: Schema.Literal('policy.set'),
    change: Schema.Union([
      Schema.Struct({
        field: Schema.Literal('bypass'),
        ...runScoped,
        bypass: Schema.Literals(APPROVAL_BYPASS_KINDS),
        /** Turning a bypass on also approves the run's requests already
         *  pending under it. */
        enabled: Schema.Boolean,
      }),
      /** Narrow the run's limit at once (a chat's `/approval`): it only
       *  ever lowers, never raises, the run's own limit. */
      Schema.Struct({
        field: Schema.Literal('limit'),
        ...runScoped,
        limit: ApprovalPolicyLimitSchema,
      }),
    ]),
  }),
]);
/** One command a surface issues to its session's runtime. */
export type RuntimeCommand = typeof RuntimeCommandSchema.Type;

/** What the runtime answers with: a typed value the host renders. */
export const OutcomeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('done') }),
  /** A message accepted: `sent` to a run a launch here holds, `queued` for
   *  the run's next resume. `followUpId` names it until the run reads it;
   *  absent for a delivery the run already had. A view at `cursor` or past
   *  it lists the message until then. */
  Schema.Struct({
    kind: Schema.Literal('followUp'),
    status: Schema.Literals(['sent', 'queued']),
    followUpId: Schema.optionalKey(Schema.String),
    cursor: CommitOrdinalSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('forked'),
    runId: RunIdSchema,
    cursor: CommitOrdinalSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('preview'),
    preview: Schema.NullOr(ToolEditContentSchema),
  }),
  Schema.Struct({ kind: Schema.Literal('draft'), text: Schema.String }),
  /** The models a `run.modelCheck` asked about that the run would refuse,
   *  each with the sentence a `run.model` for it would fail with now. */
  Schema.Struct({
    kind: Schema.Literal('modelCheck'),
    refused: Schema.Record(Schema.String, Schema.String),
  }),
]);
/** What the runtime answers a request with. */
export type Outcome = typeof OutcomeSchema.Type;

/** The requests answered with something other than `done`, by kind. */
const OUTCOME_KIND = {
  'run.fork': 'forked',
  'followUp.send': 'followUp',
  'followUp.report': 'followUp',
  'request.preview': 'preview',
  'run.modelCheck': 'modelCheck',
  'run.rewriteDraft': 'draft',
} as const satisfies Partial<Record<RuntimeCommand['kind'], Outcome['kind']>>;

/** What a request of kind `K` is answered with: `done` unless it is one of
 *  the kinds above. */
export type OutcomeOf<K extends RuntimeCommand['kind']> = Extract<
  Outcome,
  {
    kind: K extends keyof typeof OUTCOME_KIND
      ? (typeof OUTCOME_KIND)[K]
      : 'done';
  }
>;

/** Whether `outcome` answers a request of `kind`: how a client reads an
 *  answer that crossed a process boundary. */
export const isOutcomeOf = <K extends RuntimeCommand['kind']>(
  kind: K,
  outcome: Outcome,
): outcome is OutcomeOf<K> => {
  const kinds: Partial<Record<RuntimeCommand['kind'], Outcome['kind']>> =
    OUTCOME_KIND;
  return outcome.kind === (kinds[kind] ?? 'done');
};

// How a runtime request fails. Yieldable `Schema.TaggedError`s in the
// runtime, carried over the RPC edge as themselves (`RequestErrorSchema`).
// A request naming a stream the runtime no longer has is `Unavailable`,
// never a defect: with two surfaces on one session, one can act from a view
// that has not yet applied the other's `run.removed`, and a defect would
// bypass the response path and leave the sender's latch pending forever.

/** A launch here holds the run this request would act on. */
export class RunActive extends Schema.TaggedError<RunActive>()('RunActive', {
  runId: RunIdSchema,
}) {
  override get message(): string {
    return `Run ${this.runId} is running here; stop it first.`;
  }
}

/** The stream, request, or run the request names is gone or not in a state
 *  that can take it. `reason` says which, and is also its `message`, so a
 *  caller that only formats errors still shows why. */
export class Unavailable extends Schema.TaggedError<Unavailable>()(
  'Unavailable',
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

/** Nothing is left to tell the user: they cancelled the operation, or the
 *  host has already told them why it did not go through. No rejection notice
 *  is needed. */
export class Cancelled extends Schema.TaggedError<Cancelled>()(
  'Cancelled',
  {},
) {}

/** The runtime refused the request for a worded reason, which is also its
 *  `message`, so a caller that only formats errors still shows why. */
export class Rejected extends Schema.TaggedError<Rejected>()('Rejected', {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

/** How a runtime request fails: the classes themselves, which a wire
 *  carries as they are. A bridge adds its own (a request it could not parse,
 *  a handler that died) on its side. */
export const RequestErrorSchema = Schema.Union([
  RunActive,
  Unavailable,
  Cancelled,
  Rejected,
]);
/** How a runtime request fails: one of the tagged errors above. */
export type RequestError = typeof RequestErrorSchema.Type;

/** What a start takes besides its run, whichever way the run is given.
 *  Each is read once, as the run opens: its effect lands in the opening's
 *  rows, or the loop reads it and a resume passes it again (`interactive`).
 *  An option a resumed run must keep goes on `AgentConfigSchema` instead. */
export const StartOptionsSchema = Schema.Struct({
  /** The run's id. Absent, one is generated. */
  runId: Schema.optional(RunIdSchema),
  /** The earlier run this one continues in a chat: the new run starts with
   *  the approvals the person granted there. */
  continues: Schema.optional(RunIdSchema),
  /** Auto-approve this run's work (its grants start on), or narrow its
   *  policy to Ask. Absent, it follows the project's. */
  approval: Schema.optional(LaunchApprovalSchema),
  /** Keep the run open for follow-up messages after each answer, as a chat
   *  window does. Absent, the run ends after its first answer. */
  interactive: Schema.optional(Schema.Boolean),
  /** The provider API-key variables of the environment the start comes
   *  from (`OPENAI_API_KEY`, …), by variable name: a key a terminal set for
   *  this invocation, which a task running in another process would not
   *  see. The run reads them after its project's `.env` and before that
   *  process's environment, when its model binds and in what it hands a
   *  child agent CLI. Never stored: a resume passes them again. */
  apiKeys: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** The agent outside the harness that answers this task in place of the
   *  harness's loop, by the name a plugin registers it under
   *  (`Plugin.externalAgents`). It brings its own model access, prompt and
   *  tools. The run's tools select additional declarations shared by plugins. */
  externalAgent: Schema.optional(Schema.NonEmptyString),
  /** The run's title, given by its launcher: no title is generated. */
  title: Schema.optional(Schema.NonEmptyString),
  /** The spend in USD at which the run and every run it starts are
   *  stopped. */
  maxCostUsd: Schema.optional(SpendCapUsdSchema),
});

/**
 * A start as data: all of `StartInput` but the run's own tools. Either the
 * run's system text, the tools it declares and the instruction to give it
 * (the run stores them, so a resume reads nothing else), or `config`, a
 * complete configuration an application host has already resolved. A host
 * sends it to a service as it is.
 */
export const StartRequestSchema = Schema.Union([
  StartOptionsSchema.mapFields(
    Struct.assign({
      /** The run's system text: who it is and how it works. */
      system: Schema.String,
      /** The tools it declares, by name (`mcp__<server>__*` for every tool a
       *  server lists). Absent, none: it answers in text only. */
      tools: Schema.optional(Schema.Array(Schema.NonEmptyString)),
      /** The run's display name. Absent, `agent`. */
      label: Schema.optional(Schema.String),
      instruction: Schema.String,
      /** The model the run starts on; the harness names no default. */
      model: Schema.String,
    }),
  ),
  StartOptionsSchema.mapFields(Struct.assign({ config: AgentConfigSchema })),
]);
