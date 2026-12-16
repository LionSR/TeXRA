/**
 * A run's state rebuilt from its rows: what the loop continues from, for
 * `RunHistory.load`, every `RunCell.append`, and the trace stepper. Pure (no
 * IO, clocks, platform reads, synthetic ids, or Map-order dependence), so
 * the state at a commit is exactly the state a resume continues from.
 *
 * Look up a handler by row type in `ROW_HANDLERS`. Commits must strictly
 * increase. Each handler states what it requires and returns the new state
 * or a rejection. `RunCell.append` applies every batch here before
 * publishing it, so the writer checks only what a batch alone shows.
 */
import { Result, Schema, Struct } from 'effect';

import type { Continuation } from '@texra-ai/llm';
import {
  CommitOrdinalSchema,
  type CommitOrdinal,
  type OfferedTool,
  type PositionAt,
  type SessionRow,
  type SessionRowDraft,
} from '@shared/schemas';
import { NO_FACTS, withInput, type RunFacts } from './runFacts';
import { type BatchCopies, ownCopy, turnRegression } from './runRows';
import {
  outOfOrder,
  type AcceptedOperation,
  type PendingResponse,
} from './inFlight';
import { TURN_ROW_HANDLERS } from './turnRowHandlers';
import {
  measureMessages,
  type HistoryMessage,
  type Live,
  type RunHistoryRow,
} from './historyTurns';

/** The rows `RunCell.append` commits: the run history rows, and the display
 *  rows a batch commits with them (the card of a call that ended before its
 *  body started with its `tool.result`, a child's result with its boundary),
 *  which apart would be crash windows. */
export type RunHistoryDraft = Live<
  Extract<SessionRowDraft, { type: RunHistoryDraftType }>
>;
type RunHistoryDraftType =
  | 'run.position'
  | 'run.stop'
  | 'run.end'
  | 'model.message'
  | 'context.edit'
  | 'tool.intent'
  | 'script.call'
  | 'tool.result'
  | 'run.config'
  | 'tools.offered'
  | 'context.blob'
  | 'followup.queued'
  | 'followup.consumed'
  | UnreadRowType;

/** A run's stored rows break the order or shape its history keeps; the
 *  `reason` says how and `commit` where, when a row names one. */
export class RunHistoryInconsistent extends Schema.TaggedError<RunHistoryInconsistent>()(
  'RunHistoryInconsistent',
  {
    reason: Schema.Literals([
      'out-of-order', // commits not strictly increasing, or a row before the row it needs
      'orphan-settlement', // a tool.result for no pending call
      'unknown-run-row', // an unrecognized type on the run aggregate
      'mismatched-delivery', // a delivering append does not match its response's results
      'unreadable-turn', // a stored turn this build of the package cannot parse
    ]),
    detail: Schema.String,
    commit: Schema.NullOr(CommitOrdinalSchema),
  },
) {}

/**
 * Where the loop stands: its newest `run.position`, or a row inside the
 * turn that no position restates, `response.ready` from a `response`, and
 * from the `append` delivering its calls' results `results.ready`, or
 * `results.final` when that delivery ends the turn (`deliveryEndsTurn`: a
 * handed-down call's, or a result that ends it). A stop
 * writes no position: the loop stops where it stands, so a resume
 * continues from there. `turn.ready` is input consumed while waiting,
 * still between turns. A run's first position opens it: its
 * opening batch's `turn.ready`, or a fork's `waiting`.
 */
type LoopAt = PositionAt | 'response.ready' | 'results.ready' | 'results.final';

/**
 * What the loop continues from. A plain type with no schema of its own,
 * because giving it one invites persisting it. Every field is derived
 * from the row that produced it.
 */
export type RunState = RunFacts & {
  readonly commit: CommitOrdinal;
  /** The turn number of the latest run.position. */
  readonly turn: number;
  /** Wall time of the current turn's first step, unchanged on resume. */
  readonly turnStartedAt: number | null;
  /** Where the loop stands ({@link LoopAt}); `null` until the opening
   *  `run.position`: no row that needs an opened run comes before it. */
  readonly at: LoopAt | null;
  /** The model the run is on: its newest `run.config`'s. */
  readonly modelId: string | null;
  /** The backend that config's `binding` names, as written; null before
   *  the run binds. */
  readonly backend: string | null;
  /** Canonical provider history, in order. The pending response's assistant
   *  message enters only with the `append` that delivers its results. */
  readonly messages: readonly HistoryMessage[];
  /** Between edits the cell only appends to its history. */
  readonly messagesEditedAt: CommitOrdinal;
  readonly continuation: Continuation | null;
  /** The turn's accepted background operation, from its `accepted` row
   *  until its response, a `retired` row or the next turn's input. */
  readonly accepted: AcceptedOperation | null;
  /** The size and media of the current history. An edit recomputes
   *  both and invalidates the latest provider count. */
  readonly messageStats: ReturnType<typeof measureMessages>;
  readonly reportedTokens: number | null;
  readonly pendingResponse: PendingResponse | null;
  /** The latest activation and position commits. Zero precedes every row.
   *  The opening batch can write several more rows after `run.activate`. */
  readonly activatedAt: CommitOrdinal;
  readonly steppedAt: CommitOrdinal;
  /** The turn compacted for a request the window could not hold. */
  readonly overflowCompacted: boolean;
  /** The latest `tools.offered` row's set; `null` before the first. */
  readonly offeredTools: readonly OfferedTool[] | null;
  /** The address of the system text the run's context froze. */
  readonly offeredSystem: string | null;
  /** The address of the context its model was told; `null` until a step
   *  opens it (the first, and after a view edit). */
  readonly offeredContext: string | null;
  /** What it pinned besides: skills listed, module addresses. */
  readonly offeredWith: Pick<
    RowOf<'tools.offered'>['payload'],
    'skills' | 'modules'
  >;
  /** The run's `context.blob` rows: model-facing content by address. */
  readonly contents: Readonly<Record<string, Schema.Json>>;
};

/** The rows a batch commits beside run history rows, which the run state
 *  does not read: the card of a call that ended before its body started, a
 *  run's report, and a plugin's fact. */
type UnreadRowType = 'tool.start' | 'run.report' | 'plugin.fact';
/** The row types the run state reads, each with a handler in
 *  `ROW_HANDLERS`. A run's input is not among them: the inbox reads it. */
export type RunStateRowType = Exclude<
  RunHistoryDraft['type'] | 'run.activate',
  UnreadRowType | 'followup.queued' | 'followup.consumed'
>;
/** The drafts any job may commit without the run's cell: the ones the run
 *  state does not read (a run's input and the display rows above), and the
 *  run's stop and end, which nothing continues from until the next open
 *  folds them. */
export type RunInputDraft = Exclude<
  RunHistoryDraft,
  { type: Exclude<RunStateRowType, 'run.end' | 'run.stop'> }
>;

/** The state a run starts from: every field at its zero. The run program
 *  opens from this. */
export const freshRunState = (commit: CommitOrdinal): RunState => ({
  at: null,
  turn: 0,
  commit,
  turnStartedAt: null,
  modelId: null,
  backend: null,
  messages: [],
  messagesEditedAt: 0,
  continuation: null,
  accepted: null,
  messageStats: measureMessages([]),
  reportedTokens: null,
  pendingResponse: null,
  activatedAt: 0,
  steppedAt: 0,
  ...NO_FACTS,
  overflowCompacted: false,
  offeredTools: null,
  offeredWith: { skills: [], modules: {} },
  offeredSystem: null,
  offeredContext: null,
  contents: {},
});

/** Why a row cannot be applied; `applyRow` adds the row's commit. */
export type RowRejection = Pick<RunHistoryInconsistent, 'reason' | 'detail'>;
/** A handler's result: the state after its row, or why it is rejected. */
export type RowOutcome = Result.Result<RunState, RowRejection>;

/** The row of type `K`. */
type RowOf<K extends RunStateRowType> = Extract<RunHistoryRow, { type: K }>;

/** The state a row requires: any (a fresh one if there is none yet), an
 *  existing one (the row is skipped without), or an opened run, after the
 *  opening `run.position` (the row is rejected before it). */
type Requirement = 'any' | 'existing' | 'opened';

/** How the run state handles one row type. */
export type RowHandler<K extends RunStateRowType> = {
  /** The state it requires, or a function that reads that off the row. */
  readonly requires: Requirement | ((row: RowOf<K>) => Requirement);
  /** The state after the row, given one that meets the requirement and
   *  already carries the row's commit; `null` ignores the row. */
  readonly apply: (
    state: RunState,
    row: RowOf<K>,
    copies: BatchCopies,
  ) => RowOutcome | null;
};

/** One handler per row type the run state reads. `applyRow` checks each
 *  handler's requirement, so no handler checks it again. */
const ROW_HANDLERS: { readonly [K in RunStateRowType]: RowHandler<K> } = {
  ...TURN_ROW_HANDLERS,
  // The loop's own position may start a run's state.
  'run.position': {
    requires: 'any',
    apply: (state, row) => {
      const { at, turn } = row.payload;
      const problem = turnRegression(state.turn, turn);
      if (problem !== null) return outOfOrder(problem);
      return Result.succeed({
        ...state,
        at,
        turn,
        ...(at === 'turn.begin' && {
          answer: '',
          turnStartedAt: row.at,
          overflowCompacted: false,
        }),
        steppedAt: row.commit,
      });
    },
  },
  // A stop and the lifecycle's end: nothing continues from either until
  // the next open, which restarts whatever they cut.
  'run.stop': { requires: 'existing', apply: (state) => Result.succeed(state) },
  'run.end': { requires: 'existing', apply: (state) => Result.succeed(state) },
  'run.activate': {
    requires: 'existing',
    apply: (state, row) =>
      Result.succeed({ ...state, activatedAt: row.commit }),
  },
  'run.config': {
    // What the run runs on: its model, and once it binds, its backend. The
    // opening batch writes the first
    // one the loop reads (a registration's, before any history, is
    // skipped). A switch drops the old continuation and system text,
    // except while they are part of an accepted request. Resuming that
    // request requires restoring its binding first.
    requires: 'existing',
    apply: (state, row) => {
      const modelId = row.config.model ?? state.modelId;
      const binding = row.binding ?? null;
      const switched = state.modelId !== null && modelId !== state.modelId;
      return Result.succeed({
        ...state,
        modelId,
        backend: binding?.backend ?? state.backend,
        ...(switched && state.accepted === null
          ? { continuation: null, offeredSystem: null, offeredContext: null }
          : {}),
      });
    },
  },
  'context.edit': {
    // A fork's seed is its run's first view: it comes before the opening
    // position and replaces nothing, like an input that opens nothing.
    // Every other edit changes a view an opened run already holds.
    requires: ({ payload }) => (payload.cause === 'fork' ? 'any' : 'opened'),
    apply: (state, row, copies) => {
      const p = row.payload;
      if (p.cause === 'fork') {
        if (state.at !== null || state.messages.length > 0)
          return outOfOrder('a fork edit must be the first view of its run');
        return Result.succeed({
          ...state,
          messages: p.messages,
          messagesEditedAt: row.commit,
          messageStats: measureMessages(p.messages),
          input: withInput(state.input, p.input),
        });
      }
      if (p.range.to > state.messages.length)
        return outOfOrder(
          `an edit of messages [${p.range.from}, ${p.range.to}) over ${state.messages.length}`,
        );
      // The agent's own edit takes off the replacement it asked for, the
      // next one waiting: so a resume applies each exactly once.
      const [asked, ...waiting] = state.contextEdits;
      const agent = p.cause === 'edit';
      const compaction = p.cause === 'compaction' ? p : null;
      if (
        agent &&
        (asked === undefined ||
          asked.from !== p.range.from ||
          asked.to !== p.range.to)
      )
        return outOfOrder(
          `an agent's edit of messages [${p.range.from}, ${p.range.to}) is not the next replacement it asked for`,
        );
      // A model switch can clear the continuation without editing text.
      const changed = p.range.from !== p.range.to || p.messages.length > 0;
      const messages = changed
        ? [
            ...state.messages.slice(0, p.range.from),
            ...p.messages,
            ...state.messages.slice(p.range.to),
          ]
        : state.messages;
      if (changed) copies.add(messages);
      return Result.succeed({
        ...state,
        messages,
        messagesEditedAt: changed ? row.commit : state.messagesEditedAt,
        overflowCompacted:
          state.overflowCompacted || compaction?.trigger === 'overflow',
        continuation: null,
        // The next step renders the system text again, every change in it.
        offeredSystem: null,
        offeredContext: null,
        contextEdits: agent ? waiting : state.contextEdits,
        messageStats: changed ? measureMessages(messages) : state.messageStats,
        reportedTokens: changed ? null : state.reportedTokens,
      });
    },
  },
  // A new run's comes in its opening batch.
  'tools.offered': {
    requires: 'any',
    apply: (state, { payload }) =>
      Result.succeed({
        ...state,
        offeredTools: payload.tools,
        offeredWith: Struct.pick(payload, ['skills', 'modules']),
        offeredSystem: payload.system,
        offeredContext: payload.context,
      }),
  },
  'context.blob': {
    requires: 'any',
    apply: (state, { payload }, copies) => {
      // A digest is 64 hex characters, never `__proto__`: plain assignment.
      const contents = ownCopy(copies, state.contents, (c) => ({ ...c }));
      contents[payload.digest] = payload.value;
      return Result.succeed({ ...state, contents });
    },
  },
};

/** The row kinds the run state reads: what a `history` read of a run
 *  selects, so no display row reaches it. */
export const RUN_STATE_ROW_TYPES: readonly RunStateRowType[] =
  Struct.keys(ROW_HANDLERS);

/** Whether the run state reads rows of `row`'s kind: its history rows,
 *  not the cards and records a batch commits beside them. */
export const isRunStateRow = <R extends Pick<SessionRow, 'type'>>(
  row: R,
): row is Extract<R, { type: RunStateRowType }> =>
  Object.hasOwn(ROW_HANDLERS, row.type);

/** The handler for `type`. */
const handlerOf = <K extends RunStateRowType>(type: K): RowHandler<K> =>
  ROW_HANDLERS[type];

/** What `row` asks of the state it applies to. */
const requirementOf = (
  row: Extract<RunHistoryRow, { type: RunStateRowType }>,
): Requirement => {
  const handler = handlerOf(row.type);
  return typeof handler.requires === 'function'
    ? handler.requires(row)
    : handler.requires;
};

/** One row applied to `current`: rejected, applied, or (`null`) ignored. A
 *  row of a kind the state does not read is corrupt history, never a
 *  silent default: its reader selects the state's kinds. */
function applyRow(
  current: RunState | null,
  row: RunHistoryRow,
  copies: BatchCopies,
): Result.Result<RunState, RunHistoryInconsistent> | null {
  const { commit } = row;
  const inconsistent = ({ reason, detail }: RowRejection) =>
    new RunHistoryInconsistent({ reason, detail, commit });
  const rejected = (reason: RowRejection['reason'], detail: string) =>
    Result.fail(inconsistent({ reason, detail }));
  if (current !== null && commit <= current.commit)
    return rejected(
      'out-of-order',
      `commit ${commit} is not above ${current.commit}`,
    );
  if (!isRunStateRow(row)) return rejected('unknown-run-row', row.type);
  const handler = handlerOf(row.type);
  const requires = requirementOf(row);
  if (requires === 'existing' && current === null) return null;
  if (requires === 'opened' && current?.at == null)
    return rejected(
      'out-of-order',
      `${row.type} before the opening run.position`,
    );
  const state = current ?? freshRunState(commit);
  const next = handler.apply({ ...state, commit }, row, copies);
  return next === null ? null : Result.mapError(next, inconsistent);
}

/**
 * Apply `rows` to `state`. The rows must be strictly increasing in
 * `commit`; they are not reordered. `state` is `null` to rebuild a run from
 * nothing, or an earlier result to continue from it, and both give the
 * same state: the run history test checks that. `null` out means no run
 * history row was applied.
 *
 * Returns a typed inconsistency rather than throwing or defaulting: a row
 * that cannot be applied is corrupt history, not a state to degrade into.
 */
export function applyRunRows(
  state: RunState | null,
  rows: readonly RunHistoryRow[],
): Result.Result<RunState | null, RunHistoryInconsistent> {
  let current = state;
  // A row that only updates an existing state (a request, the config, an
  // activation) is not a run history row; every other row is one, and
  // needs the opening run.position by the batch's end.
  let history = false;
  const copies: BatchCopies = new WeakSet();
  for (const row of rows) {
    const next = applyRow(current, row, copies);
    if (next === null) continue;
    if (Result.isFailure(next)) return next;
    current = next.success;
    history ||= isRunStateRow(row) && requirementOf(row) !== 'existing';
  }
  if (history && current !== null && current.at === null)
    return Result.fail(
      new RunHistoryInconsistent({
        reason: 'out-of-order',
        detail: 'run history rows without an opening run.position',
        commit: current.commit,
      }),
    );
  return Result.succeed(current);
}

/** Whether the loop has written no position since its latest activation:
 *  a process took the run and has not stepped it yet. */
export const isResuming = (
  state: Pick<RunState, 'activatedAt' | 'steppedAt'>,
): boolean => state.steppedAt < state.activatedAt;
