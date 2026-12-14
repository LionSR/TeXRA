/**
 * Applies session events, live text chunks, the local runtime state and the
 * transcript subscriptions to a session's `SessionView`. Every process that
 * shows a session runs it; the transport carries the inputs, never the view.
 *
 * - Skips a listing fact (a row the cold listing also serves) older than one
 *   already applied for that run and type, whichever read delivered it.
 * - Builds transcripts only for open runs (those in the subscription set),
 *   and applies a transcript row only when its seq is past the last one
 *   applied for that run (`view.transcriptSeq`).
 * - A run exists from its `run.start` until its `run.removed`; a fact naming
 *   any other run changes nothing.
 * - After a full re-read (`replay.complete`), drops the runs the listing
 *   didn't mention.
 * - Never mutates a returned view. Copies only what changes, once per
 *   `apply` call, so unchanged objects stay `===` and a host can compare a
 *   view with the previous one by identity.
 *
 * Transcript updates read the row positions and tool count maintained by
 * the row writer. Live chunks repaint only their own rows.
 */

import { Equal, Struct, type Types } from 'effect';
import {
  programOf,
  listingKeyOf,
  isTranscriptEvent,
  runIdentityName,
  emptyUsageStats,
  sumUsageStats,
  type RunId,
  type SessionViewInput,
  type ExistenceReconciliation,
  type UnreadableRun,
  type DisplayRow,
  type TextChunk,
  type TranscriptSubscription,
  factName,
} from '@shared/schemas';
import { getModelLabel } from '@shared/model/modelLabel';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import { compareByNewestCreationTime } from '@shared/runs/runOrdering';
import { followUpDisplay } from '@shared/subagentFollowup';
import { toolCallTexts } from '@shared/toolUse';
import { isFinalRow, rowHeadline } from '../transcript/transcriptRow';
import {
  applyRunRow,
  freshSharedRunRows,
  isSharedRunRow,
  isMessage,
  queuedModelOf,
  ownCopy,
  type SharedRunRow,
} from './runRows';
import { NO_RUN_ROWS, recordAfter, standingAfter } from './runRowReads';
import { applyTranscriptEvent } from './transcriptUpdate';
import {
  applyLiveText,
  finishOpenCompactions,
  repaintOpenCards,
} from './transcriptReads';
import {
  emptyTranscript,
  emptyTranscriptIndexes,
  type TranscriptIndexes,
  type TranscriptWork,
} from './transcriptState';

import { runActions } from './runActions';
import {
  emptySessionView,
  isInterrupted,
  isLive,
  isWorking,
  childRuns,
  requireRun,
  emptyRollup,
  rollupOf,
} from './sessionView';
import type { ListedRunRecord, RunRows, SharedRunRows } from './runRowsShape';
import type { SessionView, RunView, TranscriptView } from './sessionView';

type RunStartEvent = Extract<DisplayRow, { type: 'run.start' }>;

/** One session's view, and the state its updates keep beside it. */
export interface SessionViewUpdater {
  /** The listing facts behind this view, including unavailable plugin facts. */
  readonly record: (id: RunId) => ListedRunRecord | undefined;
  /** The view after every input applied so far. */
  readonly current: () => SessionView;
  /**
   * Apply one input, or a batch in order, and return the new view: the
   * previous one when nothing changed. A throw leaves the updater's state
   * partly advanced, so its owner discards it.
   */
  readonly apply: (
    input: SessionViewInput | readonly SessionViewInput[],
  ) => SessionView;
}

/** An updater over an empty, quiet view; a `debug` input changes its
 *  transcript verbosity. */
export function makeSessionViewUpdater(): SessionViewUpdater {
  let view = emptySessionView();
  let state = emptySessionState();
  return {
    record: (id) => state.runs.get(id)?.record,
    current: () => view,
    apply: (input) => {
      const u: Update = {
        view: { ...view },
        state,
        owned: new WeakSet(),
        affected: new Set(),
      };
      let changed = false;
      for (const each of '_tag' in input ? [input] : input) {
        if (applyInput(u, each)) changed = true;
      }
      if (!changed) return view;
      if (u.affected.size > 0) updateTotals(u);
      state = u.state;
      view = u.view;
      return view;
    },
  };
}

function applyInput(u: Update, input: SessionViewInput): boolean {
  switch (input._tag) {
    case 'debug':
      // A new verbosity rebuilds the view from the replay that follows.
      if (u.view.debug === input.enabled) return false;
      u.view = emptySessionView(input.enabled);
      u.state = emptySessionState();
      u.affected.clear();
      return true;
    case 'event':
      if (input.read === 'listing') {
        u.state.listed.add(input.event.aggregateId);
      }
      return applyEvent(u, input.event, input.read);
    case 'chunk':
      return applyTextChunk(u, input);
    case 'local':
      applyLocal(u, input.runsHere);
      return true;
    case 'subscriptions':
      applySubscriptions(u, input.set);
      return true;
    case 'drained':
      reconcileExistence(u, input.existence);
      u.view.cursor = input.cursor;
      return true;
    case 'replay.complete': {
      // The input reader delivers a full re-read as one batch ending here. A
      // run the listing ahead of this marker didn't mention was deleted by
      // retention while this view was away, and no later read delivers that
      // deletion.
      for (const id of [...u.view.runs.keys()]) {
        if (!u.state.listed.has(id)) {
          removeRun(u, id);
        }
      }
      u.state.listed.clear();
      reconcileExistence(u, input.existence);
      return true;
    }
  }
}

/**
 * Existence comes from the database's sequence records (carried by the
 * `drained` and `replay.complete` markers), not from who wrote the rows. A
 * checked aggregate with no record no longer exists. The runs the same
 * read found this build cannot open are recorded and re-derived.
 */
function reconcileExistence(
  u: Update,
  existence: ExistenceReconciliation,
): void {
  for (const { runId, reason } of existence.unreadable) {
    if (u.state.unreadable.get(runId) === reason) continue;
    u.state.unreadable.set(runId, reason);
    u.affected.add(runId);
  }
  const present = new Set(existence.present);
  for (const id of existence.checkedAggregateIds) {
    if (present.has(id)) continue;
    // The reader reports an aggregate with no record as absent whether it
    // was removed or has not started yet: a subscription can name a run
    // before its `run.start` commits. So only a run the view holds goes; the
    // subscription's `transcriptSeq` entry stays, or the run's first rows
    // would be dropped.
    removeRun(u, id);
  }
}

/** Parents are always in the view before their children (`link`).
 *  Visit runs in reverse insertion order so each affected run sees
 *  its children's final totals once, even when many siblings changed. */
function updateTotals(u: Update): void {
  const { view, affected } = u;
  const rollup = { running: 0, waiting: 0 };
  for (const current of [...view.runs.values()].reverse()) {
    let run = current;
    if (affected.has(run.id)) {
      run = withAggregates(u, current);
      if (run !== current) setRun(u, run);
      if (run.parentId !== null) affected.add(run.parentId);
    }
    if (isInterrupted(run) || run.approval === 'own') rollup.waiting += 1;
    else if (isLive(run)) rollup.running += 1;
  }
  if (!Equal.equals(rollup, view.rollup)) view.rollup = rollup;
}

// ---------------------------------------------------------------------------
// State kept beside the view
// ---------------------------------------------------------------------------

/** What the updates keep for one run beside its `RunView`. */
interface RunWork {
  /** What the rows `runRows.ts` reads say about the run: `view.requests`,
   *  `RunView.queuedFollowUps` and `RunView.turn` are built from it. */
  rows: SharedRunRows;
  /** The run's record (`recordAfter`): its title, its attached parent and
   *  what its end left are read off it, so the view states none of those
   *  rules itself. */
  record: RunRows;
  /** Allocated on the first transcript input, released on unsubscribe. */
  transcript: TranscriptIndexes | undefined;
  /** The current turn's start as the rows record it: the input to
   *  `RunView.runStartedAt`, kept while the run's holder is not yet known. */
  turnStartedAt: number | null;
}

/** What one session's updates keep beside its view, never on it. */
interface SessionState {
  /** The aggregates the listing named since the last `replay.complete`. */
  readonly listed: Set<RunId>;
  /** Each run the view holds, from its `run.start` to its removal. */
  readonly runs: Map<RunId, RunWork>;
  /** One entry per `${aggregate}/${listing type}`: the commit of the newest
   *  listing fact applied for it, so an older one a later read replays is
   *  skipped. The lifecycle entry outlives its run: it keeps a replayed
   *  `run.start` from bringing a removed run back. */
  readonly latest: Map<string, number>;
  /** The runs this build cannot open, and why (`ExistenceReconciliation`). */
  readonly unreadable: Map<RunId, UnreadableRun['reason']>;
  /** The runs a launch in this process holds, as the latest local
   *  snapshot says. */
  runsHere: ReadonlySet<RunId>;
}

function emptySessionState(): SessionState {
  return {
    listed: new Set(),
    runs: new Map(),
    latest: new Map(),
    unreadable: new Map(),
    runsHere: new Set(),
  };
}

/** The view one `apply` call builds: a fresh envelope, written field by field. */
type ViewDraft = Types.Mutable<SessionView>;

/** One batch of inputs. */
interface Update {
  /** The view being built: a fresh envelope whose containers are shared
   *  with the previous view until written. */
  view: ViewDraft;
  state: SessionState;
  /** Listing and holder changes. Transcript edits alone affect no totals. */
  readonly affected: Set<RunId>;
  /** The containers this `apply` call created, written in place. Any other
   *  belongs to a view already returned and is copied on its first write. */
  readonly owned: WeakSet<object>;
}

/** `map` if this call created it, else a copy this call owns, which the
 *  caller stores back. */
const writable = <K, V>(u: Update, map: ReadonlyMap<K, V>): Map<K, V> =>
  ownCopy(u.owned, map, (held) => new Map(held));

/** `map` without `key`; a map that never held the key is not copied. */
function without<K, V>(u: Update, map: ReadonlyMap<K, V>, key: K) {
  if (!map.has(key)) return map;
  const copy = writable(u, map);
  copy.delete(key);
  return copy;
}

/** Store a run value. Every write to `view.runs` goes through here, bar the
 *  delete in `removeRun`. */
function setRun(u: Update, run: RunView): void {
  u.view.runs = writable(u, u.view.runs).set(run.id, run);
}

/** The working state of a run the view holds. */
function runWork(u: Update, runId: RunId): RunWork {
  const work = u.state.runs.get(runId);
  if (!work) throw new Error(`Run ${runId} has no working state`);
  return work;
}

/** The run's transcript working state, with the arrays this call owns and
 *  what its rows read of the view. A card can be open only while the run's
 *  rows say it is running, so a turn that is over with one open is a run
 *  nobody holds: interrupted. */
function transcriptWork(u: Update, run: RunView): TranscriptWork {
  const work = runWork(u, run.id);
  work.transcript ??= emptyTranscriptIndexes();
  return {
    ix: work.transcript,
    owned: u.owned,
    debug: u.view.debug,
    runLabels: u.view.runs,
    interrupted: turnIsOver(run),
  };
}

// ---------------------------------------------------------------------------
// Run construction
// ---------------------------------------------------------------------------

/** Fields that live only as long as the subscription. The latest line
 *  stays on the listing after the transcript closes. */
const emptyRunTranscript = () => ({
  transcript: emptyTranscript(),
  toolCalls: 0,
  thinkingActive: false,
  compactingActive: false,
});

/** The run as its `run.start` creates it, before the local snapshot applies. */
function createRun(u: Update, event: RunStartEvent, id: RunId): RunView {
  u.state.runs.set(id, {
    rows: freshSharedRunRows(),
    record: NO_RUN_ROWS,
    transcript: undefined,
    turnStartedAt: null,
  });
  const label = runIdentityName(event.identity);
  return {
    id,
    identity: event.identity,
    label,
    description: null,
    title: label,
    model: null,
    modelLabel: null,
    command: null,
    inputFiles: [],
    program: null,
    facts: {},
    workingDirectory: null,
    position: 'ready',
    outcome: null,
    holder: 'none',
    output: null,
    statusNotice: null,
    createdAt: event.commit,
    launchedAt: event.at,
    runStartedAt: null,
    lastTimestamp: event.at,
    turn: null,
    takesFollowUps: event.takesFollowUps,
    queuedFollowUps: [],
    grants: event.grants,
    context: null,
    parentId: event.parent?.id ?? null,
    launch:
      event.parent === null
        ? null
        : { id: event.parent.id, card: event.parent.call?.card ?? null },
    forkedFrom:
      event.provenance === null
        ? null
        : { id: event.provenance.from.id, at: event.provenance.at },
    forkPoint: null,
    ancestors: [],
    childIds: [],
    rollup: emptyRollup(),
    approval: 'none',
    actions: [],
    usage: emptyUsageStats(),
    treeUsage: emptyUsageStats(),
    maxCostUsd: event.maxCostUsd,
    latestLine: null,
    ...emptyRunTranscript(),
  };
}

// ---------------------------------------------------------------------------
// Ordering and topology
// ---------------------------------------------------------------------------

/** Only new runs and children whose parent just disappeared enter a list.
 *  Copy the list on the batch's first insertion, as for transcript rows. */
function insertOrdered(
  u: Update,
  ids: readonly RunId[],
  run: RunView,
): RunId[] {
  const next = ownCopy(u.owned, ids, (held) => [...held]);
  const at = next.findIndex(
    (id) => compareByNewestCreationTime(run, requireRun(u.view, id)) < 0,
  );
  next.splice(at < 0 ? next.length : at, 0, run.id);
  return next;
}

/** A moved subtree inherits its new parent's chain, root first. */
function refreshAncestors(
  u: Update,
  run: RunView,
  parent: RunView | undefined,
): void {
  const next = {
    ...run,
    parentId: parent?.id ?? null,
    ancestors: parent
      ? [...parent.ancestors, { id: parent.id, label: parent.label }]
      : [],
  };
  setRun(u, next);
  for (const id of run.childIds)
    refreshAncestors(u, requireRun(u.view, id), next);
}

// ---------------------------------------------------------------------------
// Derived per-run facts
// ---------------------------------------------------------------------------

const turnIsOver = (run: RunView): boolean =>
  run.holder === 'none' || run.position === 'waiting';

/** Apply the holder and turn boundary in input order: a subsequent
 *  transcript row must already know whether the run is interrupted. */
function updateRun(u: Update, run: RunView): void {
  const before = u.view.runs.get(run.id);
  const holder =
    run.outcome === null && u.state.runsHere.has(run.id) ? 'here' : 'none';
  const next: RunView = run.holder === holder ? run : { ...run, holder };
  if (next === before) return;
  u.affected.add(run.id);
  if (!before) return link(u, next);
  if (turnIsOver(before) === turnIsOver(next) || !runWork(u, run.id).transcript)
    return setRun(u, next);
  // A turn its rows ended closed its cards and finished its compactions.
  // Losing the holder writes no row: open cards now read as interrupted.
  const work = transcriptWork(u, next);
  const cards = repaintOpenCards(next.transcript, work);
  const transcript = work.interrupted
    ? finishOpenCompactions(cards, work)
    : cards;
  setRun(u, withTranscript(work, next, transcript));
}

/** A run waits on a request only while held here. Without a holder,
 *  nothing listens for an answer, and a resume can ask again. */
function withAggregates(u: Update, run: RunView): RunView {
  const { view } = u;
  const waiting =
    run.holder === 'here' && view.requests.some((r) => r.runId === run.id);
  const unreadable = u.state.unreadable.get(run.id);
  const children = childRuns(view, run);
  const treeUsage = sumUsageStats([
    run.usage,
    ...children.map((child) => child.treeUsage),
  ]);
  let approval: RunView['approval'] = 'none';
  if (waiting) approval = 'own';
  else if (children.some((child) => child.approval !== 'none'))
    approval = 'descendant';
  // The result its end lost (a `result-lost` error), whatever its outcome:
  // its record holds no end once an activation started it over.
  const work = runWork(u, run.id);
  const { end } = work.record;
  let statusNotice: RunView['statusNotice'] = null;
  if (unreadable !== undefined) statusNotice = { kind: unreadable };
  else if (end?.error?.kind === 'result-lost')
    statusNotice = { kind: 'lost', message: end.error.message };
  const derived = {
    approval,
    actions: runActions(run, unreadable !== undefined),
    runStartedAt: isWorking(run) && !waiting ? work.turnStartedAt : null,
    rollup: rollupOf(children),
    treeUsage,
    statusNotice,
  };
  // Only immutable derived fields are compared. A transcript can still
  // be written in place during this batch.
  return Struct.keys(derived).every((key) =>
    Equal.equals(run[key], derived[key]),
  )
    ? run
    : { ...run, ...derived };
}

// ---------------------------------------------------------------------------
// Run facts read from the transcript (here, never by a host)
// ---------------------------------------------------------------------------

function nonEmpty(text: string | undefined): string | undefined {
  return text !== undefined && text.trim().length > 0 ? text : undefined;
}

/** The newest user instruction or finished reply, falling back to the
 *  newest operational summary for a run without conversation. */
function latestLine(
  { rows, finalRows }: TranscriptView,
  last: TranscriptIndexes['last'],
): string | undefined {
  const conversation = Math.max(last.user ?? -1, last.assistant ?? -1);
  for (let i = conversation; i >= 0; i -= 1) {
    const row = rows[i];
    if (
      row.kind === 'user' ||
      (row.kind === 'assistant' &&
        (i < finalRows || isFinalRow(row, i < rows.length - 1)))
    ) {
      const line = nonEmpty(rowHeadline(row));
      if (line) return line;
    }
  }
  const operational = Math.max(
    last.tool ?? -1,
    last.log ?? -1,
    last.error ?? -1,
  );
  for (let i = operational; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.kind === 'tool') {
      const line =
        nonEmpty(toolCallTexts(row.log).headerSummary) ??
        nonEmpty(row.model.headerLabel);
      if (line) return line;
    } else if (row.kind === 'error' || row.kind === 'log') {
      const line = nonEmpty(rowHeadline(row));
      if (line) return line;
    }
  }
  return undefined;
}

/**
 * Read the run summary from the transcript and its indexes.
 * Advance `finalRows`, the contiguous leading prefix of finished rows: an
 * append-only scrollback prints rows in order, so a row is finished for
 * printing only once every row before it is. Only the tail past the previous
 * frontier is walked. A run whose turn is over finishes every open row
 * except a compaction block, which cleanup can still replace.
 */
function withTranscript(
  { ix, interrupted: turnOver }: TranscriptWork,
  run: RunView,
  transcript: TranscriptView,
): RunView {
  const { rows, finalRows } = transcript;
  let index = finalRows;
  while (index < rows.length) {
    const row = rows[index];
    if (!isFinalRow(row, index < rows.length - 1)) {
      // Bridge cleanup can still replace a planned/running compaction after
      // a cancellation, so it finishes only on its own typed terminal state,
      // never on the final stream status.
      if (row.kind === 'compactionActivity' || !turnOver) break;
    }
    index += 1;
  }
  if (index !== finalRows) transcript = { ...transcript, finalRows: index };
  const thinking = rows[ix.last.thinking ?? -1];
  return {
    ...run,
    transcript,
    toolCalls: ix.toolCalls,
    thinkingActive:
      !turnOver && thinking?.kind === 'thinking' && thinking.streaming,
    compactingActive:
      !turnOver &&
      ix.compactionState.blocks.some((block) => block.status === 'running'),
    latestLine: latestLine(transcript, ix.last) ?? run.latestLine,
  };
}

/** Apply one live chunk to its run's transcript; a chunk for a run the view
 *  does not hold is dropped. Returns whether the chunk changed anything. */
function applyTextChunk(u: Update, chunk: TextChunk): boolean {
  const run = u.view.runs.get(chunk.runId);
  if (!run) return false;
  const applied = applyLiveText(run.transcript, transcriptWork(u, run), chunk);
  if (applied.outcome === 'repainted')
    setRun(u, { ...run, transcript: applied.transcript });
  return applied.outcome !== 'ignored';
}

// ---------------------------------------------------------------------------
// Durable events
// ---------------------------------------------------------------------------

/** A durable event `runRows.ts` does not handle, other than a priced turn. */
type OwnEvent = Exclude<DisplayRow, SharedRunRow | { type: 'usage' }>;

/** What the event changes on its own run, whose `record` already holds it
 *  (topology, session-level fields and the transcript are the caller's). */
function applyRunEvent(
  run: RunView,
  event: OwnEvent,
  record: RunRows,
): RunView {
  switch (event.type) {
    case 'log':
    case 'process.output':
    case 'tool.start':
    case 'tool.end':
    case 'stream.start':
    case 'stream.end':
    case 'response.finalized':
    case 'run.start':
    case 'approval.policy':
    case 'run.removed':
    case 'run.stop':
      // `applyEvent` creates and removes the run; the rest change the
      // transcript or session-level fields, and a stop's interruption
      // reaches the view as the end it leads to.
      return run;
    case 'run.activate':
      // Every activation (the launch, a resume, a follow-up) sets the run
      // running (`applyEvent` puts it there), which clears its outcome; the
      // tool-call count is the run's and carries over, its last output does
      // not. Its turn's clock starts here (`applyEvent`).
      return { ...run, turn: null, output: null };
    case 'run.config': {
      // A process has no model; any other run is on its newest config's.
      const { config } = event;
      // Trimmed, as its launch reads it (`parseWorkingDirectory`).
      const workingDirectory = config.workingDirectory?.trim();
      const kept = config.model ?? run.model;
      const model = run.identity.kind === 'process' ? null : kept;
      return {
        ...run,
        model,
        modelLabel: model === null ? null : getModelLabel(model),
        command: run.identity.kind === 'process' ? config.instruction : null,
        inputFiles: 'inputFiles' in config ? config.inputFiles : [],
        workingDirectory: workingDirectory || null,
        program: programOf(config)?.name ?? null,
      };
    }
    case 'context.state':
      return {
        ...run,
        context: {
          inputTokens: event.inputTokens,
          contextWindow: event.contextWindow,
          utilizationPercent: roundedUtilizationPercent(
            event.inputTokens,
            event.contextWindow,
          ),
        },
      };
    case 'plugin.fact':
      return {
        ...run,
        facts: { ...run.facts, [factName(event)]: event.value },
      };
    case 'run.description':
      // A title the record did not take (a model's, under a user's) changes
      // nothing.
      return record.title !== event
        ? run
        : {
            ...run,
            description: event.description,
            title: event.description || run.label,
          };
    case 'run.end':
      // The run ended (`applyEvent` puts it at its outcome) with its output.
      return { ...run, output: event.output };
  }
}

/** One shared row, applied by `runRows.ts` and projected onto the session's
 *  containers and the run. `unresolved` is the partial read, not a defect: a
 *  cold listing delivers only the requests still open, so the opening a
 *  decision answers may never have reached this view. A replayed row is
 *  below its `latest` entry and never reaches here. */
function applyRowFacts(u: Update, run: RunView, event: SharedRunRow): RunView {
  const work = runWork(u, run.id);
  const before = work.rows;
  const verdict = applyRunRow(before, event, u.owned);
  if (verdict.kind === 'contradiction') {
    throw new Error(`${event.type} on ${run.id}: ${verdict.detail}`);
  }
  if (verdict.kind !== 'applied') return run;
  const moved = verdict.rows;
  const after: SharedRunRows = { ...before, ...moved };
  work.rows = after;
  // Only an accepted opening adds a request. Keep the order across runs
  // and match a decision by both ids, without revisiting past decisions.
  if (event.type === 'request.opened') {
    const { requestId, payload, answeredBy } = event;
    const pending = ownCopy(u.owned, u.view.requests, (open) => [...open]);
    pending.push({ runId: run.id, requestId, payload, answeredBy });
    u.view.requests = pending;
  } else if (event.type === 'request.decided') {
    u.view.requests = u.view.requests.filter(
      (r) => r.runId !== run.id || r.requestId !== event.requestId,
    );
  }
  const queued =
    moved.followUps === undefined
      ? run
      : {
          ...run,
          queuedFollowUps: queuedMessages(after),
          queuedModel: queuedModelOf(after.followUps),
        };
  // A position moves the turn, and a wait is a point a fork may cut at;
  // where it leaves the run is `applyEvent`'s.
  if (moved.at === undefined) return queued;
  return event.type === 'run.position' && event.payload.at === 'waiting'
    ? { ...queued, turn: after.turn, forkPoint: event.seq }
    : { ...queued, turn: after.turn };
}

/** The run's untaken messages (not its own requests), as the view shows them. */
const queuedMessages = (rows: SharedRunRows): RunView['queuedFollowUps'] =>
  rows.followUps.filter(isMessage).map((f) => ({
    followUpId: f.followUpId,
    text: followUpDisplay(f.content),
  }));

/** Place a run at creation or when its parent is removed. A new run
 *  is not in the view yet, so a trace naming itself as its parent also
 *  lands at the top level and cannot create a cycle. */
function link(u: Update, run: RunView): void {
  const { view } = u;
  const parent =
    run.parentId === null ? undefined : view.runs.get(run.parentId);
  if (parent) {
    setRun(u, {
      ...parent,
      childIds: insertOrdered(u, parent.childIds, run),
    });
  } else {
    view.order = insertOrdered(u, view.order, run);
  }
  refreshAncestors(u, run, parent);
}

/** Apply one durable event. Returns whether it changed anything. */
function applyEvent(
  u: Update,
  event: DisplayRow,
  read: Extract<SessionViewInput, { _tag: 'event' }>['read'],
): boolean {
  // Where a lifecycle row leaves its run, which moves its transcript too.
  const standing = standingAfter(event);
  const transcriptChanged =
    read !== 'listing' && (isTranscriptEvent(event) || standing !== null)
      ? applyTranscriptRow(u, event)
      : false;
  const listingType = listingKeyOf(event);
  if (listingType === null) return transcriptChanged;
  // Ordered by commit per (aggregate, listing key), whatever the read.
  const listingKey = `${event.aggregateId}/${listingType}`;
  const { latest } = u.state;
  const newest = latest.get(listingKey);
  if (newest !== undefined && event.commit <= newest) return transcriptChanged;

  const runId = event.aggregateId;
  const known = u.view.runs.get(runId);
  // Only `run.start` creates a run, once. A fact for a run without one
  // changes nothing and leaves no entry (its publisher logs it).
  let before: RunView;
  if (known) before = known;
  else if (event.type === 'run.start') before = createRun(u, event, runId);
  else return false;
  latest.set(listingKey, event.commit);
  if (event.type === 'run.removed') return removeRun(u, runId);
  const work = runWork(u, runId);
  const record = recordAfter(work.record, event);
  work.record = record;

  // The rows the run loop's state is also built from are applied once, in
  // `runRows.ts`; every other row is the view's own.
  let own: RunView;
  if (isSharedRunRow(event)) {
    own = applyRowFacts(u, before, event);
  } else if (event.type === 'usage') {
    // The listing's row is the run's spend through its commit; every other
    // read's row is one priced turn. `latest` above is the run's high-water
    // commit, so a turn one read already counted never counts twice.
    own = {
      ...before,
      usage:
        read === 'listing'
          ? event.usage
          : sumUsageStats([before.usage, event.usage]),
    };
  } else {
    own = applyRunEvent(before, event, record);
  }
  // Where a lifecycle row leaves the run: the one standing writer. Inside a
  // turn its clock keeps the turn's start, which an activation starts over
  // (an interrupted run's old start would count the time nothing ran it);
  // out of one it clears.
  if (event.type === 'run.activate') work.turnStartedAt = null;
  if (standing !== null) {
    own = { ...own, position: standing.position, outcome: standing.outcome };
    work.turnStartedAt =
      standing.position === 'running' ? (work.turnStartedAt ?? event.at) : null;
  }
  if (event.type === 'run.end') {
    // A run can end with a row unfinalized: its end drops all live text.
    work.transcript?.live.clear();
  }
  // Reads arrive in any order: older history never moves the clock back.
  const lastTimestamp = Math.max(own.lastTimestamp, event.at);
  updateRun(u, {
    ...own,
    lastTimestamp,
    grants: record.grants ?? own.grants,
  });
  return true;
}

/** One transcript or lifecycle row onto a subscribed run's transcript. */
function applyTranscriptRow(u: Update, event: DisplayRow): boolean {
  const applied = u.view.transcriptSeq.get(event.aggregateId);
  if (applied === undefined || event.seq <= applied) return false;
  const run = u.view.runs.get(event.aggregateId);
  if (!run) return false;
  const work = transcriptWork(u, run);
  const transcript = applyTranscriptEvent(run.transcript, work, event);
  u.view.transcriptSeq = writable(u, u.view.transcriptSeq).set(
    event.aggregateId,
    event.seq,
  );
  // A filtered row still advances the run's seq. Keep the run and transcript
  // references stable when that row showed nothing.
  if (transcript === run.transcript) return true;
  const lastTimestamp = Math.max(run.lastTimestamp, event.at);
  setRun(u, withTranscript(work, { ...run, lastTimestamp }, transcript));
  return true;
}

/**
 * Remove a run (its `run.removed`, or a re-read that no longer finds it):
 * every session-level entry keyed by it goes, with its transcript and its
 * working state, and its children become top-level. Its `latest` entries
 * stay: the lifecycle one keeps a replayed `run.start` from bringing it back.
 */
function removeRun(u: Update, runId: RunId): boolean {
  const { view, state } = u;
  const run = view.runs.get(runId);
  if (!run) return false;
  view.runs = without(u, view.runs, run.id);
  state.runs.delete(run.id);
  state.unreadable.delete(run.id);
  u.affected.add(run.id);
  const aggregateId = run.id;
  view.transcriptSeq = without(u, view.transcriptSeq, aggregateId);
  if (view.requests.some((r) => r.runId === run.id)) {
    view.requests = view.requests.filter((r) => r.runId !== run.id);
  }
  const parent =
    run.parentId === null ? undefined : view.runs.get(run.parentId);
  if (parent) {
    setRun(u, {
      ...parent,
      childIds: parent.childIds.filter((id) => id !== run.id),
    });
    u.affected.add(parent.id);
  } else {
    view.order = view.order.filter((id) => id !== run.id);
  }
  for (const id of run.childIds) link(u, requireRun(view, id));
  return true;
}

/** Only a run that gained or lost its holder and its ancestors can change. */
function applyLocal(u: Update, runsHere: readonly RunId[]): void {
  const previous = u.state.runsHere;
  u.state.runsHere = new Set(runsHere);
  for (const id of new Set([...previous, ...runsHere])) {
    const run = u.view.runs.get(id);
    if (run) updateRun(u, run);
  }
}

/**
 * The transcript subscription set: an aggregate entering it gets its
 * `transcriptSeq` entry at the seq the subscription names; one leaving it
 * loses its transcript (rows, stages, compactions, live text) and its
 * entry, keeping every listing fact.
 */
function applySubscriptions(
  u: Update,
  set: readonly TranscriptSubscription[],
): void {
  const { view } = u;
  const subscribed = new Map(set.map((s) => [s.id, s.fromSeq]));
  for (const [id, fromSeq] of subscribed) {
    if (!view.transcriptSeq.has(id))
      view.transcriptSeq = writable(u, view.transcriptSeq).set(id, fromSeq);
  }
  for (const id of [...view.transcriptSeq.keys()]) {
    if (subscribed.has(id)) continue;
    view.transcriptSeq = without(u, view.transcriptSeq, id);
    const run = view.runs.get(id);
    if (!run) continue;
    runWork(u, run.id).transcript = undefined;
    setRun(u, { ...run, ...emptyRunTranscript() });
  }
}
