/**
 * The session state every renderer reads (`sessionViewUpdate.ts`). Successive
 * views share unchanged branches of the run index. Display order comes from
 * `order` and each run's `childIds`.
 *
 * Interaction state (selection, drafts, recording, expansion, focus, scroll)
 * is never here.
 */
import { HashMap, Iterable, Option, Schema, Struct } from 'effect';

import {
  AgentConfigSchema,
  ListedMessageSourceSchema,
  ActivatedSkillsSchema,
  isPlainAgentIdentity,
  CardStageIdSchema,
  RunIdSchema,
  CommitOrdinalSchema,
  ContextStateDataSchema,
  MessageSenderSchema,
  PendingRequestSchema,
  RunActionSchema,
  RunIdentitySchema,
  RunOutcomeSchema,
  RunPositionSchema,
  StageSchema,
  StoredMediaSchema,
  TokenUsageStatsSchema,
  type RunId,
  RUN_OUTCOME,
  type ResumeRejection,
  type RunOutcome,
  FactNameSchema,
  FailedTurnSchema,
  ModelRetrySchema,
  usedUpPlanOf,
  NonNegativeIntSchema,
  PositiveIntSchema,
} from '@shared/schemas';
import type { TranscriptRow } from '@shared/transcript/transcriptRow';
import { takesMessages } from './runRowsShape';
import type { ReadonlyDeep } from './readonlyDeep';

/**
 * Where a run stands, one case per state a reader tells apart. The run's
 * record (`loopOf`) says whether it is inside a turn, between turns or
 * ended; the process's holders say whether a launch here drives it.
 */
const RunStandingSchema = Schema.Union([
  /** Held here before its first activation. */
  Schema.Struct({ kind: Schema.Literal('created') }),
  /** Held here inside a turn. `since`: the turn's start, the clock a host
   *  shows; null while the run waits on a person. */
  Schema.Struct({
    kind: Schema.Literal('running'),
    since: Schema.NullOr(PositiveIntSchema),
  }),
  /** Between turns, its next message continuing it; `held` while a launch
   *  here still drives it, `failed` when its last turn ended on a failed
   *  model call. */
  Schema.Struct({
    kind: Schema.Literal('waiting'),
    held: Schema.Boolean,
    failed: Schema.optionalKey(FailedTurnSchema),
  }),
  /** Cut while it worked: not ended, not between turns, and nobody here
   *  drives it (its process stopped before it finished). A resume
   *  continues it. `stopped` when a Stop of it was recorded and its end
   *  was not: the person stopped it and the process exited before the stop
   *  finished, so it waits for them as one whose stop finished does — also
   *  when the Stop reached it between turns, where it is this and not
   *  `waiting`, so no failed turn of it is sent again. */
  Schema.Struct({
    kind: Schema.Literal('interrupted'),
    stopped: Schema.optionalKey(Schema.Literal(true)),
  }),
  /** Ended on the outcome its `run.end` wrote, until an activation starts
   *  it over. */
  Schema.Struct({ kind: Schema.Literal('ended'), outcome: RunOutcomeSchema }),
]);
/** Where a run stands ({@link RunView}'s `standing`). */
export type RunStanding = typeof RunStandingSchema.Type;

/**
 * A run's transcript slice: what hosts paint, and nothing else. The updater
 * keeps the run's working state (row and group positions, the compaction
 * projection's state, the live text per streaming row) beside the view,
 * never on it (`transcriptState.ts`), so a host can neither depend on nor
 * mutate it. The slice is replaced on every change and never written after
 * the update that produced it returns. Row and block elements are the shared
 * renderers' own TypeScript shapes, stated here rather than re-declared.
 */
const TranscriptViewSchema = Schema.Struct({
  /** The transcript rows (`transcriptUpdate.ts`) plus the compaction rows,
   *  in first-appearance order. */
  rows: Schema.Array(Schema.declare((_u): _u is TranscriptRow => true)),
  /** One entry per stage: a script's, projected from its `script` card
   *  and the cards under it. */
  stages: Schema.Array(StageSchema),
  /** The contiguous leading prefix of rows whose finalizing event has been
   *  applied: what an append-only scrollback may print. */
  finalRows: NonNegativeIntSchema,
  /** The messages suggested in this conversation that the person has not
   *  sent, the latest offer first: where they find one again once it has left
   *  the input. */
  suggested: Schema.Array(Schema.String),
});
/** A stream's transcript slice: what hosts paint. */
export type TranscriptView = ReadonlyDeep<typeof TranscriptViewSchema.Type>;

/** One message waiting for its run, as every host lists it. The run reads it
 *  at its next step, except as `due`, `holdUntil` and `interrupted` say. */
const QueuedMessageSchema = Schema.Struct({
  followUpId: Schema.String,
  /** The message as its transcript row will show it (`followUpDisplay`). */
  text: Schema.String,
  /** Who sent it; absent on a person's own message, as on that row. */
  sender: Schema.optionalKey(MessageSenderSchema),
  /** What a person attached to it, and the skills they activated with it. */
  media: Schema.optionalKey(Schema.Array(StoredMediaSchema)),
  skills: Schema.optionalKey(ActivatedSkillsSchema),
  /** The time, in epoch milliseconds, from which the run reads a note it
   *  wrote itself (the `wake` tool). */
  due: Schema.optionalKey(Schema.Int),
  /** Read when the run's current turn ends, not at its next step. */
  holdUntil: Schema.optionalKey(Schema.Literal('turn')),
  /** Waits for a later message to continue the run: a stop or a failure
   *  holds it back (`isHeldBack`). */
  interrupted: Schema.optionalKey(Schema.Literal(true)),
  /** A person can take it back while it waits (`followUp.remove`). */
  removable: Schema.optionalKey(Schema.Literal(true)),
});
/** One message waiting for its run. */
export type QueuedMessage = ReadonlyDeep<typeof QueuedMessageSchema.Type>;

/** When a run continues with nobody asking, in epoch milliseconds: the
 *  earliest among the notes it wrote itself for later (`wake`) and the time
 *  its failed turn is sent again; undefined when nothing will continue it.
 *  A time already past came while no process held the run. */
export const continuesAt = ({
  queuedFollowUps,
  standing,
}: Pick<RunView, 'queuedFollowUps' | 'standing'>): number | undefined => {
  const times = queuedFollowUps.flatMap(({ due, interrupted }) =>
    interrupted ? [] : (due ?? []),
  );
  const resendAt = failedTurnOf({ standing })?.resendAt;
  if (resendAt !== undefined) times.push(resendAt);
  return times.length > 0 ? Math.min(...times) : undefined;
};

/** A task summary. A live text fragment leaves it in place. */
const RunViewSchema = Schema.Struct({
  /** The run id: the aggregate's logical id, minted once at launch. */
  id: RunIdSchema,
  /** From `run.start`; every run has one. */
  identity: RunIdentitySchema,
  /** The run identity's display name: agent, tool, or script name. */
  label: Schema.String,
  /** The run's title: the user's rename, else the AI one-liner. */
  description: Schema.NullOr(Schema.String),
  /** The title shown on every surface, from a description, assignment or label. */
  title: Schema.String,
  /** What the run's next model call uses. A script's or a program's run
   *  calls none itself: the agents it starts begin on this. */
  model: Schema.NullOr(Schema.String),
  /** The model to show for the run (`modelSelectionLabel`): the selection it
   *  was given, effort and mode included, not what its route snapped the
   *  effort to. Null for a run that calls no model itself, which shows none. */
  modelLabel: Schema.NullOr(Schema.String),
  /** The service and delivery that opened this conversation. */
  messageSource: Schema.optional(ListedMessageSourceSchema),
  /** Full, untruncated command that spawned a process run. */
  command: Schema.NullOr(Schema.String),
  /** The run's input files, from `run.config`. */
  inputFiles: Schema.Array(Schema.String),
  /** Each plugin row kind's latest value, by `plugin/kind` (`plugin.fact`):
   *  undecoded here, read through its plugin's reader. */
  facts: Schema.Record(FactNameSchema, Schema.Json),
  /** The directory its tool calls run in, from `run.config`; null before
   *  its config, or when it names none. */
  workingDirectory: Schema.NullOr(Schema.String),
  /** Where the run stands: one case of `RunStandingSchema`; its `kind`
   *  is the one-word status a model reads of a run (the run listing, the
   *  `runs` table of the history query). */
  standing: RunStandingSchema,
  /** The failed model call it is about to send again by itself, while its
   *  process waits to; null otherwise. */
  retrying: Schema.NullOr(ModelRetrySchema),
  /** What the run's banner says: its end lost its result, in that
   *  error's words. Null: nothing. An interrupted run is read from its
   *  `standing`, not from a notice. */
  statusNotice: Schema.NullOr(Schema.String),
  /** Immutable: the commit ordinal of this run's `run.start`; the
   *  ordering key. */
  createdAt: CommitOrdinalSchema,
  /** Commit of the latest `run.activate`, shared by every handle on that activation. */
  activation: Schema.NullOr(CommitOrdinalSchema),
  /** Wall-clock time of `run.start`, ms since the epoch: the launch time a
   *  host prints. `createdAt` orders; this never does. */
  launchedAt: PositiveIntSchema,
  lastTimestamp: Schema.Number,
  /** The run's one-based turn, from its latest `run.position` (the loop
   *  commits `state.turn + 1`). Null
   *  before the first position, after every activation, and for a process
   *  run, which has no loop of its own. */
  turn: Schema.NullOr(NonNegativeIntSchema),
  /** `run.start.takesFollowUps`. */
  takesFollowUps: Schema.Boolean,
  /** The messages it has yet to read, in the order they were sent, each
   *  under its own `followUpId`. */
  queuedFollowUps: Schema.Array(QueuedMessageSchema),
  /** Latest `context.state`. */
  context: Schema.NullOr(ContextStateDataSchema),
  /** The run it is listed under: its launcher, while the view lists
   *  that run. */
  parentId: Schema.NullOr(RunIdSchema),
  /** The top-level task of this conversation, itself for a root. */
  rootId: RunIdSchema,
  /** Its launch edge (`run.start.parent`), kept when its launcher is no
   *  longer listed: the launcher's tool card it was launched from
   *  (`parent.call.card`; null for a launch no call made). Null for a
   *  root. */
  launch: Schema.NullOr(
    Schema.Struct({
      card: Schema.NullOr(Schema.String),
      /** The script stage that issued the call, even when its transcript is closed. */
      stageId: CardStageIdSchema,
    }),
  ),
  /** The task this one was forked from and the finished point it was cut at
   *  (`run.start.provenance`); null for a run its own launch began. */
  forkedFrom: Schema.NullOr(
    Schema.Struct({ id: RunIdSchema, at: PositiveIntSchema }),
  ),
  /** The turn its newest wait follows (a `run.position` at `waiting`); null
   *  before its first turn ends, when there is nothing to fork. A run
   *  resumed while it waits writes that wait again, so this alone tells
   *  whether another turn has ended. */
  finishedTurn: Schema.NullOr(NonNegativeIntSchema),
  /** `runOrdering` rule. */
  childIds: Schema.Array(RunIdSchema),
  /** Descendants: `open` counts those without an outcome, including idle
   *  conversations, `waiting` those needing the user and `agents` the
   *  agents. `dispatched` leaves out the runs a script's calls started,
   *  which the script's own stage lists, and what is under them: `running`
   *  counts live runs, `kinds` every run by the kind `runNoun` names it by,
   *  so a count can say "2 agents, 1 command", and `outcomes` the ended
   *  ones. Every surface that says what a run started reads it. */
  rollup: Schema.Struct({
    open: NonNegativeIntSchema,
    waiting: NonNegativeIntSchema,
    agents: NonNegativeIntSchema,
    dispatched: Schema.Struct({
      running: NonNegativeIntSchema,
      kinds: Schema.Struct({
        agent: NonNegativeIntSchema,
        process: NonNegativeIntSchema,
        script: NonNegativeIntSchema,
      }),
      outcomes: Schema.Struct({
        completed: NonNegativeIntSchema,
        failed: NonNegativeIntSchema,
        cancelled: NonNegativeIntSchema,
      }),
    }),
  }),
  /** Whether the run, or one under it, waits on a person's answer. */
  asking: Schema.Literals(['none', 'own', 'descendant']),
  /** What a host may offer on the run now (`runActions`). */
  actions: Schema.Array(RunActionSchema),
  /** The run's metered total. A `usage` row is one priced turn and the view
   *  sums them; a cold listing read delivers the store's per-run sum as one
   *  row instead, which the view takes as the total, so both reads leave the
   *  same figure here. */
  usage: TokenUsageStatsSchema,
  /** The spend of this run and every run under it, finished or not: its own
   *  `usage` plus each child's `treeUsage`, summed once per batch from
   *  children to parents. The one task total every host shows (footer, script
   *  card, status line), so no host sums a tree. */
  treeUsage: TokenUsageStatsSchema,
  /** The spend cap the run was started with (`run.start.maxCostUsd`),
   *  which `treeUsage.cost` is held to; null for none. */
  maxCostUsd: Schema.NullOr(Schema.Finite),
  /** The tool calls the run has finished (completed or failed), counted
   *  from its transcript's tool cards while the view builds its transcript,
   *  so no host counts rows. */
  toolCalls: NonNegativeIntSchema,
  /** The newest thinking row is still streaming. */
  thinkingActive: Schema.Boolean,
  /** A context compaction is in progress. */
  compactingActive: Schema.Boolean,
  /** The run's latest line: a script run's newest operational summary,
   *  any other run's newest user instruction or finished model reply. */
  latestLine: Schema.NullOr(Schema.String),
  /** A finished child's answer preview, even without a transcript. */
  resultPreview: Schema.NullOr(Schema.String),
  /** The next steps the agent offers, each a message the person can send, the
   *  one it recommends first (`followup.suggested`); empty without any, once
   *  the run goes on, and while a message queued after them waits. */
  suggestedFollowUps: Schema.Array(Schema.String),
  /** The name of the registered program the run opened on
   *  (`script.name`); null otherwise. A program's run takes no messages. */
  program: Schema.NullOr(Schema.String),
});
/** One stream of the {@link SessionListing}. */
export type RunView = ReadonlyDeep<typeof RunViewSchema.Type>;

/** When a run launched and where it stands: what its status reads. */
const RUN_STATUS_FIELDS = [
  'launchedAt',
  'standing',
  'asking',
  'turn',
  'finishedTurn',
] as const;

/** A run's current status and its launch details, without its transcript. */
export const RUN_SETUP_FIELDS = Object.freeze([
  ...RUN_STATUS_FIELDS,
  'description',
  'identity',
  'model',
  'parentId',
  'takesFollowUps',
] as const);

/** One stored run's setup and lifecycle, read together for resume and
 *  export. A non-agent run has no agent configuration. */
export const RunSetupSchema = Schema.Struct({
  ...Struct.pick(RunViewSchema.fields, RUN_SETUP_FIELDS),
  config: Schema.NullOr(AgentConfigSchema),
  /** Whether a person can continue the run from its stored rows, ownership
   *  aside. */
  continues: Schema.Boolean,
});
/** The saved setup of an existing run. */
export type RunSetup = typeof RunSetupSchema.Type;

const RunStatusKeySchema = Schema.Union([
  RunPositionSchema,
  RunOutcomeSchema,
  Schema.Literals([
    'starting',
    'resuming',
    'interrupted',
    'waitingOnUser',
    'limited',
  ]),
]);

/** A run's outcome, loop position or more specific status while in progress. */
export type RunStatusKey = typeof RunStatusKeySchema.Type;

/** Select top-level runs, newest first. */
export const ProjectRunQuerySchema = Schema.Struct({
  prefix: Schema.optional(Schema.String),
  limit: Schema.optional(NonNegativeIntSchema),
});
/** Select ids beginning with a literal, case-sensitive `prefix` and take
 *  the newest `limit` matches. Omit either for no restriction. The task
 *  list across projects also keeps live matches beyond the limit. */
export type ProjectRunQuery = typeof ProjectRunQuerySchema.Type;

/** Select top-level agent runs in one project. */
export const AgentRunQuerySchema = Schema.Struct({
  prefix: ProjectRunQuerySchema.fields.prefix,
  limit: Schema.optional(
    Schema.Union([
      NonNegativeIntSchema,
      Schema.Struct({
        continues: NonNegativeIntSchema,
        blocked: NonNegativeIntSchema,
      }),
    ]),
  ),
});
/** Match the same literal id prefix as {@link ProjectRunQuery}. A numeric
 *  limit counts every match. With `{ continues, blocked }`, omit finished
 *  programs, keep at most `blocked` explanations and stop once `continues`
 *  resumable runs have been found. */
export type AgentRunQuery = typeof AgentRunQuerySchema.Type;

/** A top-level run in the task list across projects. */
export const ProjectRunSchema = Schema.Struct({
  /** The project folder. */
  workspace: Schema.String,
  /** The id of the machine the folder is on, when that is not this one
   *  (`WorkspaceRoots.machine`). */
  machine: Schema.optionalKey(Schema.String),
  /** The store and creation commit identify this task even if its id is reused. */
  historyId: Schema.NonEmptyString,
  createdAt: RunViewSchema.fields.createdAt,
  runId: RunViewSchema.fields.id,
  /** The title shown in the session. */
  label: RunViewSchema.fields.title,
  statusKey: RunStatusKeySchema,
  launchedAt: RunViewSchema.fields.launchedAt,
  /** This process holds the run, including while it waits for a message. */
  live: Schema.Boolean,
  /** When the task continues with nobody asking, in epoch milliseconds;
   *  absent when nothing will continue it. */
  continuesAt: Schema.optionalKey(Schema.Int),
});
/** The project and status of one top-level run. */
export type ProjectRun = typeof ProjectRunSchema.Type;

/** A worker's turn in a particular project, including a task stopped
 * and later continued, or an id reused after deletion. */
export const ProjectTurnSchema = Schema.Struct({
  ...Struct.pick(ProjectRunSchema.fields, [
    'workspace',
    'historyId',
    'createdAt',
    'runId',
  ]),
  ...Struct.pick(RunViewSchema.fields, [
    'label',
    'activation',
    'turn',
    'standing',
  ]),
});

/** The title and status history lists take from a run. */
export const LISTED_RUN_FIELDS = Object.freeze([
  'id',
  ...RUN_STATUS_FIELDS,
  'title',
  'program',
] as const);

/** An agent run a person started, with the facts needed for a history
 *  list. The full configuration is available through `Session.records`. */
export const AgentRunListingEntrySchema = Schema.Struct({
  ...Struct.pick(RunViewSchema.fields, LISTED_RUN_FIELDS),
  identity: RunIdentitySchema.members[0],
  /** The saved configuration's label, which can differ from the title. */
  agentLabel: Schema.String,
  model: Schema.String,
  /** Whether a person can continue the run in this process, whatever its
   *  outcome: `continues` for a finished conversation, which takes another
   *  message, as for an interrupted run; `finished` for a program and for an
   *  ended run launched to run once (`isEndedOneShot`); `blocked` with why its rows cannot be
   *  continued in this build (they could not be read, or they hold a fact of a plugin this process does not
   *  load). Ownership and loadability are decided when the run is opened. */
  continuation: Schema.Union([
    Schema.Struct({ kind: Schema.Literals(['continues', 'finished']) }),
    Schema.Struct({ kind: Schema.Literal('blocked'), cause: Schema.String }),
  ]),
});
/** A top-level agent run as a history list shows it. */
export type AgentRunListingEntry = typeof AgentRunListingEntrySchema.Type;

/** Apply a history limit to runs in newest-first order. A window that
 *  omits the open conversation can apply the same rule to the rest. */
export function* takeAgentRuns<
  T extends Pick<AgentRunListingEntry, 'continuation'>,
>(entries: Iterable<T>, limit: AgentRunQuery['limit']): Generator<T> {
  if (typeof limit !== 'object') {
    yield* limit === undefined ? entries : Iterable.take(entries, limit);
    return;
  }
  let { continues, blocked } = limit;
  if (continues === 0) return;
  for (const entry of entries) {
    if (entry.continuation.kind === 'continues') {
      yield entry;
      if (--continues === 0) return;
    } else if (entry.continuation.kind === 'blocked' && blocked > 0) {
      blocked--;
      yield entry;
    }
  }
}

/** The `rollup` of a run that started nothing, built fresh per run. */
export const emptyRollup = () => ({
  open: 0,
  waiting: 0,
  agents: 0,
  dispatched: {
    running: 0,
    kinds: { agent: 0, process: 0, script: 0 },
    outcomes: { completed: 0, failed: 0, cancelled: 0 },
  },
});

/** Add a child's contribution, or subtract its previous contribution as
 *  one changed run updates its parent. A child waiting between turns, held
 *  or not, nothing asked of the user, has delivered its turn: it does not
 *  count as running. */
export function countChild(
  rollup: ReturnType<typeof emptyRollup>,
  child: RunView,
  delta: 1 | -1,
): void {
  const under = child.rollup;
  rollup.agents +=
    delta * ((child.identity.kind === 'agent' ? 1 : 0) + under.agents);
  rollup.open +=
    delta * ((child.standing.kind === 'ended' ? 0 : 1) + under.open);
  rollup.waiting += delta * ((waitsOnUser(child) ? 1 : 0) + under.waiting);
  if (child.launch?.stageId !== undefined) return;
  const { dispatched } = rollup;
  dispatched.running +=
    delta * ((isLive(child) ? 1 : 0) + under.dispatched.running);
  dispatched.kinds[child.identity.kind] += delta;
  for (const kind of Struct.keys(dispatched.kinds))
    dispatched.kinds[kind] += delta * under.dispatched.kinds[kind];
  const outcome = outcomeOf(child);
  if (outcome) dispatched.outcomes[outcome] += delta;
  for (const key of Struct.keys(dispatched.outcomes))
    dispatched.outcomes[key] += delta * under.dispatched.outcomes[key];
}

/** Whether a launch in this process owns the run: before its first
 *  activation, inside a turn and between turns, until the run ends. */
export const isHeld = (run: Pick<RunView, 'standing'>): boolean => {
  const { standing } = run;
  return standing.kind === 'waiting'
    ? standing.held
    : standing.kind === 'created' || standing.kind === 'running';
};

/** Whether this process holds the run and it is not idle: working a turn,
 *  held before its first activation, or waiting between turns on a request
 *  of its own (an idle run's turn is delivered and its next message
 *  continues it). The one reading of a running run every count uses: a
 *  run's `rollup` and the session's. */
export const isLive = (run: Pick<RunView, 'standing' | 'asking'>): boolean =>
  run.standing.kind === 'waiting'
    ? run.standing.held && run.asking === 'own'
    : isHeld(run);

/** Whether the run is between turns: it waits for input or has ended. */
export const atTurnEnd = ({ standing }: Pick<RunView, 'standing'>): boolean =>
  standing.kind === 'waiting' || standing.kind === 'ended';

/** Whether the run is between turns and has read what it was sent, so its
 *  latest reply answers all of it. A note it wrote itself for later, a
 *  message a stop or a failure left in its queue and work it left running
 *  in the background do not count: each starts another turn if it is read. */
export const atRest = (
  run: Pick<RunView, 'standing' | 'queuedFollowUps'>,
): boolean => atTurnEnd(run) && !hasMessageToRead(run);

/** Whether the run's queue holds a message it reads as soon as its loop
 *  asks: one sent to it, neither a note for later nor one a stop or a
 *  failure left for the person. */
const hasMessageToRead = ({
  queuedFollowUps,
}: Pick<RunView, 'queuedFollowUps'>): boolean =>
  queuedFollowUps.some(
    ({ due, interrupted }) => due === undefined && !interrupted,
  );

/**
 * What `run` has to do with nobody asking, at `now`: `'now'` while it
 * works, asks a person (`isLive`), has a message to read or has reached the
 * time it goes on by itself; that time while it is still to come; null when
 * only a person continues it. A turn cut while it worked is not counted:
 * whether it goes on unasked is its host's choice. The one reading of what
 * keeps a project's process, what closing it would cut and what reopening
 * it continues.
 */
export function unattendedWork(
  run: Pick<RunView, 'standing' | 'asking' | 'queuedFollowUps'>,
  now: number,
): 'now' | number | null {
  const at = continuesAt(run);
  if (isLive(run) || hasMessageToRead(run) || (at !== undefined && at <= now))
    return 'now';
  return at ?? null;
}

/** Whether the run was cut while it worked (its `interrupted` standing). */
export const isInterrupted = (run: Pick<RunView, 'standing'>): boolean =>
  run.standing.kind === 'interrupted';

/** Whether a Stop of the run was recorded and its end was not: its process
 *  exited before the stop finished. The person stopped it, so nothing
 *  continues it unasked; an activation would clear that Stop and send the
 *  request it was stopped on again. */
export const wasStopped = (run: Pick<RunView, 'standing'>): boolean =>
  run.standing.kind === 'interrupted' && run.standing.stopped === true;

/**
 * The one reading of a run's status: a request waiting on the user, its own
 * or one of a run under it, outranks its standing. A run waiting after a
 * failed turn reads as the failure: `limited` when a plan ran out, which its
 * reset clears, else `failed`.
 */
export function runStatusKey(
  run: Pick<
    RunView,
    'standing' | 'asking' | 'turn' | 'identity' | 'finishedTurn'
  >,
): RunStatusKey {
  const { standing } = run;
  if (run.asking !== 'none') return 'waitingOnUser';
  switch (standing.kind) {
    case 'interrupted':
      return 'interrupted';
    case 'ended':
      return standing.outcome;
    case 'created':
      return 'ready';
    case 'waiting':
      if (standing.failed === undefined) return 'waiting';
      return usedUpPlanOf(standing.failed.failure) ? 'limited' : 'failed';
    case 'running':
      if (run.turn === null && isPlainAgentIdentity(run.identity))
        return hasSavedSteps(run) ? 'resuming' : 'starting';
      return 'running';
  }
}

/** Whether the run is working a turn in this process right now (a pending
 *  question is still the turn's). */
export const isWorking = (run: Pick<RunView, 'standing'>): boolean =>
  run.standing.kind === 'running';

/** The run's outcome once it ended; null while it lasts. */
export const outcomeOf = (run: Pick<RunView, 'standing'>): RunOutcome | null =>
  run.standing.kind === 'ended' ? run.standing.outcome : null;

/** The failed model call a waiting run's last turn ended on, which its latest
 *  reply therefore does not answer; undefined when that turn finished. A run
 *  that ended says so in its outcome. */
export const failedTurnOf = ({ standing }: Pick<RunView, 'standing'>) =>
  standing.kind === 'waiting' ? standing.failed : undefined;

/** Whether the run's last turn left something to read: it answered and waits,
 *  or it ended by itself. A run the user cancelled is not news to them. */
export const hasNews = (run: Pick<RunView, 'standing'>): boolean => {
  const outcome = outcomeOf(run);
  return outcome === null
    ? run.standing.kind === 'waiting'
    : outcome !== RUN_OUTCOME.CANCELLED;
};

/** The clock a host shows: the turn's start while the run is busy on it;
 *  null while it waits on a person, is interrupted or between turns. */
export const turnStartedAt = (run: Pick<RunView, 'standing'>): number | null =>
  run.standing.kind === 'running' ? run.standing.since : null;

/** Whether the run itself waits on its user: a request of its own waits
 *  here, or it is interrupted. The one reading every count of runs waiting
 *  on the user takes: a run's `rollup`, the session's and `needsUser`. */
export const waitsOnUser = (
  run: Pick<RunView, 'standing' | 'asking'>,
): boolean => run.asking === 'own' || isInterrupted(run);

/** Whether the run or a run under it needs the user ({@link waitsOnUser}). */
export const needsUser = (run: RunView): boolean =>
  waitsOnUser(run) || run.rollup.waiting > 0;

/** Whether the run and the runs under it have spent its cap. */
export const isAtCap = <Run extends Pick<RunView, 'maxCostUsd' | 'treeUsage'>>(
  run: Run,
): run is Run & { readonly maxCostUsd: number } =>
  run.maxCostUsd !== null && run.treeUsage.cost >= run.maxCostUsd;

/** An ended run can still have open work under it. */
export const hasOpenWork = (run: RunView): boolean =>
  run.standing.kind !== 'ended' || run.rollup.open > 0;

/** Whether the run has saved steps to continue from: a turn under way
 *  (`turn`) or a finished one (`finishedTurn`). A run whose first activation
 *  has taken no loop step has none. */
export const hasSavedSteps = (run: Pick<RunView, 'turn' | 'finishedTurn'>) =>
  run.turn !== null || run.finishedTurn !== null;

/**
 * Whether a run takes a follow-up at all, the one rule every host reads (it
 * decides whether the composer shows). A run launched taking none
 * (`takesFollowUps`) and a run whose rows this build cannot read take none;
 * a run still going or waiting takes one, as does a stopped agent with
 * saved steps, which a resume continues from its history, whoever launched
 * it: a run a run launched reports to its launcher when the resumed cycle
 * ends.
 */
export function acceptsFollowUp(run: RunView): boolean {
  if (!takesMessages(run)) return false;
  if (isHeld(run) && run.standing.kind !== 'created') return true;
  if (run.identity.kind !== 'agent' || run.program) return false;
  // An external agent's conversation has no loop steps: its next message
  // resumes it, whenever its last turn ended.
  return run.identity.tool !== undefined || hasSavedSteps(run);
}

/** One session's view at one moment: its runs and requests. */
const SessionListingSchema = Schema.Struct({
  runs: Schema.HashMap(RunIdSchema, RunViewSchema),
  /** The process's latest list of holders, keyed by run. True while it
   *  asks for a decision. A holder can precede its start or outlive its end. */
  local: Schema.ReadonlyMap(RunIdSchema, Schema.Boolean),
  /** Runs at their spend cap with work left in their tree. */
  atCap: Schema.ReadonlySet(RunIdSchema),
  /** Top-level ids, `runOrdering` rule. */
  order: Schema.Array(RunIdSchema),
  /** Project-level counts: runs `waiting` on the user here (interrupted,
   *  or asking), and the other `running` ones (`isLive`). Every surface that
   *  shows how many runs are running reads this and derives nothing. */
  rollup: Schema.Struct({
    running: NonNegativeIntSchema,
    waiting: NonNegativeIntSchema,
  }),
  /** Requests this client can answer, in the order the process lists them.
   *  Each names a run in this view that no other client controls. */
  requests: Schema.Array(PendingRequestSchema),
});
/**
 * The summaries, controls and questions shared by all readers of the list.
 * An update to transcript text alone leaves this object unchanged.
 */
export type SessionListing = ReadonlyDeep<typeof SessionListingSchema.Type>;

const SessionViewSchema = Schema.Struct({
  /** The history whose commits the cursor counts, once known. */
  historyId: Schema.optional(Schema.NonEmptyString),
  listing: SessionListingSchema,
  /** The latest complete batch, including commits with no visible effect. */
  cursor: CommitOrdinalSchema,
  /** The selected run ids. Writing rows leaves the selection unchanged. */
  subscriptions: Schema.ReadonlySet(RunIdSchema),
  /** Content for the selected runs, including their unfinished text. */
  transcripts: Schema.HashMap(RunIdSchema, TranscriptViewSchema),
});
/** One immutable snapshot. The listing and selected transcripts include
 *  the same complete batch of inputs. */
export type SessionView = ReadonlyDeep<typeof SessionViewSchema.Type>;

/** The selected transcript, absent when the reader has no subscription. */
export function transcriptOf(
  view: SessionView,
  id: RunId | undefined,
): TranscriptView | undefined {
  return id === undefined
    ? undefined
    : Option.getOrUndefined(HashMap.get(view.transcripts, id));
}

/** A request a run waits on a person for, as `SessionListing` lists it:
 *  which run asks, the request's id, and its payload (`payload.kind` is
 *  what is asked: a command, an edit, a question). */
export type PendingRequest = SessionListing['requests'][number];

/** Look up a run in this view. A selection can be absent or name a run
 *  removed since the user made it. */
export function runViewOf<Run extends RunView = RunView>(
  view: { readonly runs: HashMap.HashMap<RunId, Run> } | undefined,
  id: RunId | null | undefined,
): Run | undefined {
  return view === undefined || id == null
    ? undefined
    : Option.getOrUndefined(HashMap.get(view.runs, id));
}

/** The run a listing's reader selected, while `view` still lists it. A run
 *  id can be used again after its run is deleted, and a project's history
 *  can be replaced, so the id alone could name another conversation. */
export function selectedRunOf(
  { listing, historyId }: Pick<SessionView, 'listing' | 'historyId'>,
  selected: Pick<ProjectRun, 'runId' | 'historyId' | 'createdAt'>,
): RunView | undefined {
  const run = runViewOf(listing, selected.runId);
  return historyId === selected.historyId &&
    run?.createdAt === selected.createdAt
    ? run
    : undefined;
}

/** The runs above a task, nearest first, in this listing. */
export function* ancestorRuns(
  view: Pick<SessionListing, 'runs'>,
  run: RunView,
): Generator<RunView> {
  // A path through N runs can have at most N - 1 edges.
  let remaining = HashMap.size(view.runs);
  while (run.parentId !== null) {
    if (--remaining <= 0) throw new Error(`Parent cycle at run ${run.id}`);
    run = requireRun(view, run.parentId);
    yield run;
  }
}

/** Whether `run` is `root` or is listed under it, even several levels down. */
export function inRunTree(
  view: Pick<SessionListing, 'runs'>,
  run: RunView | undefined,
  root: RunId | undefined,
): boolean {
  if (!run || root === undefined) return false;
  if (run.id === root || run.parentId === root || run.rootId === root)
    return true;
  if (run.parentId === null || run.parentId === run.rootId) return false;
  for (const parent of ancestorRuns(view, run))
    if (parent.parentId === root) return true;
  return false;
}

/** The run that owns the conversation's budget and follow-up policy. */
export function rootRunOf(
  view: Pick<SessionListing, 'runs'>,
  run: RunView | undefined,
): RunView | undefined {
  return run && run.parentId !== null ? runViewOf(view, run.rootId) : run;
}

/** The run under `id`, which the view holds: an id in `order` or a run's
 *  `childIds` names a run of `runs`, so a miss is a broken view and throws. */
export function requireRun<Run extends RunView = RunView>(
  view: { readonly runs: HashMap.HashMap<RunId, Run> },
  id: RunId,
): Run {
  const run = runViewOf(view, id);
  if (run === undefined) throw new Error(`The session view holds no run ${id}`);
  return run;
}

/** The runs held by this process whose starts are visible and whose ends
 *  have yet to arrive. */
export function* heldRuns(view: SessionListing): Generator<RunView> {
  for (const id of view.local.keys()) {
    const run = runViewOf(view, id);
    if (run && isHeld(run)) yield run;
  }
}

/** The view's top-level runs, in its order. */
export const topRuns = (
  view: Pick<SessionListing, 'runs' | 'order'>,
): readonly RunView[] => view.order.map((id) => requireRun(view, id));

/** The runs `run` launched and the view holds under it, in launch order. */
export const childRuns = <Run extends RunView = RunView>(
  view: { readonly runs: HashMap.HashMap<RunId, Run> },
  run: Pick<RunView, 'childIds'>,
): readonly Run[] => run.childIds.map((id) => requireRun(view, id));

/** One listing and the new requests and turn endings it can announce. */
export interface Attention {
  readonly listing: SessionListing;
  readonly arrived: readonly PendingRequest[];
  readonly finished: readonly RunView[];
}

/** How busy a session reads in a title: idle, running, or waiting on an answer. */
export type SessionTitleState = 'idle' | 'running' | 'question';
/**
 * The project-level activity every title and status pill shows, read from the
 * view and nothing else: a pending request outranks a run working right
 * now; a conversation waiting on its user is idle.
 */
export function sessionActivity(view: SessionListing): SessionTitleState {
  if (view.requests.length) return 'question';
  return Iterable.some(heldRuns(view), isWorking) ? 'running' : 'idle';
}

/** The empty view an updater starts from, at cursor zero. */
export function emptySessionView(): SessionView {
  return {
    listing: {
      runs: HashMap.empty(),
      local: new Map(),
      atCap: new Set(),
      order: [],
      rollup: { running: 0, waiting: 0 },
      requests: [],
    },
    cursor: 0,
    subscriptions: new Set(),
    transcripts: HashMap.empty(),
  };
}

/**
 * The run and its descendants in breadth-first order, indexed by id.
 * A root this view does not list has no descendants in it.
 */
export function descendantRuns(
  view: Pick<SessionListing, 'runs'>,
  rootRunId: RunId,
): ReadonlyMap<RunId, RunView> {
  const tree = new Map<RunId, RunView>();
  const root = runViewOf(view, rootRunId);
  if (!root) return tree;
  tree.set(root.id, root);
  // A Map iterator visits entries added during the walk, parents first.
  for (const run of tree.values())
    for (const id of run.childIds) tree.set(id, requireRun(view, id));
  return tree;
}

/** Why no turn of the run can start: its spend cap, or one of a run above it,
 *  is reached. Null when none is. */
export function capRejection(
  view: SessionListing,
  runId: RunId,
): ResumeRejection | null {
  const self = runViewOf(view, runId);
  if (self === undefined) return null;
  for (const run of Iterable.prepend(ancestorRuns(view, self), self))
    if (isAtCap(run))
      return {
        kind: 'capReached',
        maxCostUsd: run.maxCostUsd,
        spentUsd: run.treeUsage.cost,
      };
  return null;
}
