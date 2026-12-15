/**
 * Applies session events, live text chunks, the local runtime state and the
 * transcript subscriptions to a session's `SessionView`. Every process that
 * shows a session runs it; the transport carries the inputs, never the view.
 *
 * - Skips a listing fact (a row the cold listing also serves) older than one
 *   already applied for that run and type, whichever read delivered it.
 * - Builds transcripts only for open runs (those in the subscription set),
 *   and applies a sequence only when it is past the last complete read
 *   for that run (`view.transcriptSeq`).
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

import { Equal, HashMap, Struct, type Types } from 'effect';
import {
  listingKeyOf,
  isTranscriptEvent,
  runIdentityName,
  emptyUsageStats,
  sumUsageStats,
  type RunId,
  type SessionViewInput,
  type LocalSnapshot,
  type DisplayRow,
  type TextChunk,
  type TranscriptSubscription,
  factName,
} from '@shared/schemas';
import { modelSelectionLabel } from '@shared/model/modelLabel';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import { compareByNewestCreationTime } from '@shared/runs/runOrdering';
import { followUpDisplay } from '@shared/subagentFollowup';
import { toolCallTexts } from '@shared/toolUse';
import { isFinalRow, rowHeadline } from '../transcript/transcriptRow';
import { ownCopy, turnRegression } from './runRows';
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
  hasOpenWork,
  isInterrupted,
  isLive,
  isWorking,
  rootIdOf,
  runViewOf,
  emptyRollup,
  countChild,
} from './sessionView';
import type { RunRows } from './runRowsShape';
import type { SessionView, RunView, TranscriptView } from './sessionView';

type RunStartEvent = Extract<DisplayRow, { type: 'run.start' }>;

/** One session's view, and the state its updates keep beside it. */
export interface SessionViewUpdater {
  /** The listing facts behind this view, including unavailable plugin facts. */
  readonly record: (id: RunId) => RunRows | undefined;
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

/** An updater over an empty, quiet view. */
export function makeSessionViewUpdater(): SessionViewUpdater {
  let view = emptySessionView();
  const state = emptySessionState();
  return {
    record: (id) => state.runs.get(id)?.record,
    current: () => view,
    apply: (input) => {
      const u: Update = {
        view: { ...view },
        state,
        owned: new WeakSet(),
        changed: new Set(),
        activity: new Set(),
        spend: new Set(),
      };
      let changed = false;
      for (const each of '_tag' in input ? [input] : input) {
        if (applyInput(u, each)) changed = true;
      }
      if (!changed) return view;
      placeRuns(u);
      if (u.activity.size || u.spend.size) updateTotals(u, view);
      if (u.finished)
        u.view.turnChanges = {
          previous: view.turnChanges?.current ?? null,
          // A full replay needs no second copy of the session's ids.
          current: u.activity.size < state.runs.size ? u.activity : new Set(),
        };
      if (u.changed.size) {
        // When most of a project disappeared, publish the survivors.
        const rebuild = state.runs.size < u.changed.size;
        u.view.runs = HashMap.mutate(
          rebuild ? HashMap.empty<RunId, RunView>() : view.runs,
          (runs) => {
            for (const id of rebuild ? state.runs.keys() : u.changed) {
              const work = state.runs.get(id);
              if (!work) {
                HashMap.remove(runs, id);
                continue;
              }
              const { run } = work;
              const controlledElsewhere = state.controlledElsewhere.has(
                rootIdOf(run),
              );
              if (controlledElsewhere !== run.controlledElsewhere) {
                const next = { ...run, controlledElsewhere };
                work.run = { ...next, actions: runActions(next) };
                // A Set iterator visits appended ids. Only a change of
                // control needs to reach the rest of the conversation.
                for (const child of run.childIds) u.changed.add(child);
              }
              HashMap.set(runs, id, work.run);
            }
          },
        );
      }
      // Requests can arrive before their runs. Publish the ones this client
      // can answer once the batch has established each run's conversation.
      if (
        (state.localRequests.length || view.requests.length) &&
        (u.view.local !== view.local ||
          u.additions !== undefined ||
          state.runs.size !== HashMap.size(view.runs))
      ) {
        const requests = state.localRequests.filter(({ runId }) => {
          const run = state.runs.get(runId)?.run;
          return run && !run.controlledElsewhere;
        });
        if (!Equal.equals(requests, view.requests)) u.view.requests = requests;
      }
      view = u.view;
      return view;
    },
  };
}

function applyInput(u: Update, input: SessionViewInput): boolean {
  switch (input._tag) {
    case 'event':
      if (input.read === 'listing' && input.event.type === 'run.start') {
        u.state.listed.add(input.event.aggregateId);
      }
      return applyEvent(u, input.event, input.read);
    case 'chunk':
      return applyTextChunk(u, input);
    case 'local':
      applyLocal(u, input);
      return true;
    case 'subscriptions':
      applySubscriptions(u, input.set);
      return true;
    case 'drained':
      u.view.cursor = input.cursor;
      return true;
    case 'replay.complete': {
      // The tail may repeat the last transcript row of the replay.
      u.transcriptCommit = undefined;
      // A deletion collected while this reader was away has no row left
      // to replay. The full listing names every run that still exists.
      const missing = new Set<RunId>();
      for (const id of u.state.runs.keys())
        if (!u.state.listed.has(id)) missing.add(id);
      if (missing.size) removeRuns(u, missing);
      u.state.listed.clear();
      return true;
    }
  }
}

/** Process children before parents. A charge changes spend, while a
 *  holder, a request or a turn changes activity. Only the corresponding
 *  calculation travels up the tree. */
function updateTotals(u: Update, previous: SessionView): void {
  const { view, activity, spend } = u;
  const rollup = { ...previous.rollup };
  const counts = new Map<RunId, ReturnType<typeof emptyRollup>>();
  const count = (run: RunView, delta: 1 | -1) => {
    if (isInterrupted(run) || run.approval === 'own') rollup.waiting += delta;
    else if (isLive(run)) rollup.running += delta;
    // A child's contribution to its parent includes its whole subtree.
    // Subtract the old contribution before adding the new one. A deleted
    // parent can already have been replaced under the same id.
    const id = run.parentId;
    if (id === null) return;
    const parent = u.state.runs.get(id);
    if (
      !parent ||
      (delta < 0 && runViewOf(previous, id)?.createdAt !== parent.run.createdAt)
    )
      return;
    let totals = counts.get(id);
    if (!totals) {
      const current = parent.run.rollup;
      totals = { ...current, kinds: { ...current.kinds } };
      counts.set(id, totals);
    }
    countChild(totals, run, delta);
    if (run.approval !== 'none') parent.childApprovals += delta;
    activity.add(id);
  };
  const setCap = (id: RunId, reached: boolean) => {
    if (reached === view.atCap.has(id)) return;
    const caps = ownCopy(u.owned, view.atCap, (held) => new Set(held));
    if (reached) caps.add(id);
    else caps.delete(id);
    view.atCap = caps;
  };
  const ids = new Set([...activity, ...spend]);
  const changed: RunView[] = [];
  for (const id of ids) {
    const run = u.state.runs.get(id)?.run;
    if (!run) {
      const removed = runViewOf(previous, id);
      if (removed) count(removed, -1);
      setCap(id, false);
      continue;
    }
    changed.push(run);
    if (run.parentId !== null) ids.add(run.parentId);
  }
  for (const run of changed.sort(
    (a, b) => b.ancestors.length - a.ancestors.length,
  )) {
    const { id, parentId } = run;
    if (!activity.has(id) && !spend.has(id)) continue;
    let next = run;
    if (activity.has(id)) {
      const before = runViewOf(previous, id);
      next = withActivity(u, run, counts.get(id) ?? run.rollup);
      if (next !== before) {
        if (before) count(before, -1);
        count(next, 1);
      }
    }
    if (spend.has(id)) {
      const treeUsage = run.childIds.length
        ? sumUsageStats([
            run.usage,
            ...run.childIds.map((id) => runWork(u, id).run.treeUsage),
          ])
        : run.usage;
      if (!Equal.equals(treeUsage, run.treeUsage)) {
        next = { ...next, treeUsage };
        if (parentId !== null) spend.add(parentId);
      }
    }
    if (next.maxCostUsd !== null)
      setCap(id, hasOpenWork(next) && next.treeUsage.cost >= next.maxCostUsd);
    if (next !== run) setRun(u, next);
  }
  if (!Equal.equals(rollup, view.rollup)) view.rollup = rollup;
}

// ---------------------------------------------------------------------------
// State kept beside the view
// ---------------------------------------------------------------------------

/** What the updates keep for one run beside its `RunView`. */
interface RunWork {
  /** Latest version, published once after all rows of the batch. */
  run: RunView;
  /** The run's record (`recordAfter`): its title, its attached parent and
   *  what its end left are read off it, so the view states none of those
   *  rules itself. */
  record: RunRows;
  /** Allocated on the first transcript input, released on unsubscribe. */
  transcript: TranscriptIndexes | undefined;
  /** Number of children whose subtree has a pending approval. This
   *  survives a request on the parent that hides the child's request. */
  childApprovals: number;
  /** The current turn's start as the rows record it: the input to
   *  `RunView.runStartedAt`, kept while the run's holder is not yet known. */
  turnStartedAt: number | null;
}

/** What one session's updates keep beside its view, never on it. */
interface SessionState {
  /** All requests in the local input, including those awaiting a run. */
  localRequests: SessionView['requests'];
  /** The conversation roots another client controls. */
  controlledElsewhere: ReadonlySet<RunId>;
  /** The aggregates the listing named since the last `replay.complete`. */
  readonly listed: Set<RunId>;
  /** Each run the view holds, from its `run.start` to its removal. */
  readonly runs: Map<RunId, RunWork>;
  readonly label: (id: string) => string | undefined;
  /** One entry per `${aggregate}/${listing type}`: the commit of the newest
   *  listing fact applied for it, so an older one a later read replays is
   *  skipped. The lifecycle entry outlives its run: it keeps a replayed
   *  `run.start` from bringing a removed run back. */
  readonly latest: Map<string, number>;
}

function emptySessionState(): SessionState {
  const runs = new Map<RunId, RunWork>();
  const byName: ReadonlyMap<string, RunWork> = runs;
  return {
    localRequests: [],
    controlledElsewhere: new Set(),
    listed: new Set(),
    runs,
    label: (id) => byName.get(id)?.run.label,
    latest: new Map(),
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
  /** Each run to publish or remove at the end of the batch. */
  readonly changed: Set<RunId>;
  /** The two independent totals that can change in a batch. */
  readonly activity: Set<RunId>;
  finished?: boolean;
  readonly spend: Set<RunId>;
  /** New roots and children, grouped by the list they join. */
  additions?: Map<RunId | null, RunId[]>;
  /** One stored commit can show several rows together in this batch. */
  transcriptCommit?: number;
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

function setRun(u: Update, run: RunView): void {
  runWork(u, run.id).run = run;
  u.changed.add(run.id);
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
    runLabels: u.state.label,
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
  const label = runIdentityName(event.identity);
  const run: RunView = {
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
    controlledElsewhere: false,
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
        : {
            id: event.parent.id,
            card: event.parent.call?.card ?? null,
            stageId: event.stageId,
          },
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
    resultPreview: null,
    ...emptyRunTranscript(),
  };
  u.state.runs.set(id, {
    run,
    record: NO_RUN_ROWS,
    childApprovals: 0,
    transcript: undefined,
    turnStartedAt: null,
  });
  return run;
}

// ---------------------------------------------------------------------------
// Ordering and topology
// ---------------------------------------------------------------------------

/** New runs arrive in commit order, so one reversed batch precedes the
 *  existing list. A promoted child or older replay can cross that boundary. */
function placeRuns(u: Update): void {
  if (!u.additions?.size) return;
  const compare = (a: RunId, b: RunId) =>
    compareByNewestCreationTime(runWork(u, a).run, runWork(u, b).run);
  for (const [id, added] of u.additions) {
    const parent = id === null ? undefined : runWork(u, id).run;
    const listed = added.reverse().concat(parent?.childIds ?? u.view.order);
    if (
      added.some((child, i) => {
        const after = listed[i + 1];
        return after !== undefined && compare(child, after) > 0;
      })
    )
      listed.sort(compare);
    if (parent) setRun(u, { ...parent, childIds: listed });
    else u.view.order = listed;
  }
  u.additions.clear();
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
  for (const id of run.childIds) refreshAncestors(u, runWork(u, id).run, next);
}

// ---------------------------------------------------------------------------
// Derived per-run facts
// ---------------------------------------------------------------------------

const turnIsOver = (run: RunView): boolean =>
  run.holder === 'none' || run.position === 'waiting';

/** Apply the holder and turn boundary in input order: a subsequent
 *  transcript row must already know whether the run is interrupted. */
function updateRun(u: Update, run: RunView, before: RunView | undefined): void {
  const holder =
    run.outcome === null && u.view.local.has(run.id) ? 'here' : 'none';
  const next: RunView = run.holder === holder ? run : { ...run, holder };
  u.activity.add(run.id);
  if (run.position === 'waiting' || run.outcome !== null) u.finished = true;
  if (next === before) return;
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

/** A run waits on a request only while held here: the process that
 *  holds it lists the requests its calls wait on. */
function withActivity(
  u: Update,
  run: RunView,
  rollup: RunView['rollup'],
): RunView {
  const work = runWork(u, run.id);
  const waiting = run.holder === 'here' && u.view.local.get(run.id);
  let approval: RunView['approval'] = 'none';
  if (waiting) approval = 'own';
  else if (work.childApprovals > 0) approval = 'descendant';
  // The result its end lost (a `result-lost` error), whatever its outcome:
  // its record holds no end once an activation started it over.
  const { end } = work.record;
  const statusNotice =
    end?.error?.kind === 'result-lost' ? end.error.message : null;
  const derived = {
    approval,
    actions: runActions(run),
    runStartedAt: isWorking(run) && !waiting ? work.turnStartedAt : null,
    rollup,
    statusNotice,
    resultPreview: end?.preview ?? null,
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
 *  does not hold is dropped. A row it opens stands at the run's latest
 *  time until its response gives it its own. Returns whether the chunk
 *  changed anything. */
function applyTextChunk(u: Update, chunk: TextChunk): boolean {
  const run = u.state.runs.get(chunk.runId)?.run;
  if (!run) return false;
  const work = transcriptWork(u, run);
  const applied = applyLiveText(run.transcript, work, chunk, run.lastTimestamp);
  if (applied.outcome === 'repainted')
    setRun(u, withTranscript(work, run, applied.transcript));
  return applied.outcome !== 'ignored';
}

// ---------------------------------------------------------------------------
// Durable events
// ---------------------------------------------------------------------------

/** What the event changes on its own run, whose `record` already holds it
 *  (topology, session-level fields and the transcript are the caller's). */
function applyRunEvent(
  u: Update,
  run: RunView,
  event: Exclude<DisplayRow, { type: 'usage' }>,
  record: RunRows,
): RunView {
  switch (event.type) {
    case 'log':
    case 'process.output':
    case 'tool.start':
    case 'tool.end':
    case 'response':
    case 'run.start':
    case 'approval.policy':
    case 'run.removed':
    case 'run.stop':
    case 'run.end':
      // `applyEvent` creates and removes the run; the rest change the
      // transcript or session-level fields, and a stop's interruption
      // reaches the view as the end it leads to.
      return run;
    case 'run.activate':
      // Every activation (the launch, a resume, a follow-up) sets the run
      // running (`applyEvent` puts it there), which clears its outcome; the
      // tool-call count carries over. Its turn starts here (`applyEvent`).
      return { ...run, turn: null };
    case 'run.position':
      return {
        ...run,
        turn: event.payload.turn,
        forkPoint: event.payload.at === 'waiting' ? event.seq : run.forkPoint,
      };
    case 'followup.queued': {
      const queuedFollowUps = ownCopy(u.owned, run.queuedFollowUps, (held) => [
        ...held,
      ]);
      queuedFollowUps.push({
        followUpId: event.followUpId,
        text: followUpDisplay(event.content),
      });
      return { ...run, queuedFollowUps };
    }
    case 'followup.consumed':
      return {
        ...run,
        queuedFollowUps: run.queuedFollowUps.filter(
          ({ followUpId }) => followUpId !== event.followUpId,
        ),
      };
    case 'run.config': {
      // A process has no model; any other run is on its newest config's.
      const { config } = event;
      // Only root conversations get automatic titles. For a delegated task
      // use the assignment, respecting any redaction in its display text.
      const assignment =
        run.parentId !== null &&
        run.identity.kind === 'agent' &&
        'assignment' in config
          ? config.assignment
          : '';
      // Trimmed, as its launch reads it (`parseWorkingDirectory`).
      const workingDirectory = config.workingDirectory?.trim();
      const kept = config.model ?? run.model;
      const model = run.identity.kind === 'process' ? null : kept;
      return {
        ...run,
        title: run.description || assignment || run.label,
        model,
        modelLabel: model === null ? null : modelSelectionLabel(model),
        command:
          run.identity.kind === 'process' && 'instruction' in config
            ? config.instruction
            : null,
        inputFiles: 'inputFiles' in config ? config.inputFiles : [],
        workingDirectory: workingDirectory || null,
        program: 'program' in config ? config.program : null,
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
  }
}

/** Place a run at creation or when its parent is removed. A new run
 *  is not in the view yet, so a trace naming itself as its parent also
 *  lands at the top level and cannot create a cycle. */
function link(u: Update, run: RunView): void {
  const parent =
    run.parentId === null || run.parentId === run.id
      ? undefined
      : u.state.runs.get(run.parentId)?.run;
  const id = parent?.id ?? null;
  const additions = (u.additions ??= new Map<RunId | null, RunId[]>());
  const added = additions.get(id);
  if (added) added.push(run.id);
  else additions.set(id, [run.id]);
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
  // The pending key names one delivery. Once seen, even a replay after
  // consumption cannot put it back in the queue.
  if (
    newest !== undefined &&
    (event.commit <= newest || event.type === 'followup.queued')
  )
    return transcriptChanged;

  const runId = event.aggregateId;
  const known = u.state.runs.get(runId)?.run;
  // Only `run.start` creates a run, once. A fact for a run without one
  // changes nothing and leaves no entry (its publisher logs it).
  let before: RunView;
  if (known) before = known;
  else if (event.type === 'run.start') before = createRun(u, event, runId);
  else return false;
  latest.set(listingKey, event.commit);
  if (event.type === 'run.removed') {
    removeRuns(u, new Set(event.runIds).add(runId));
    return true;
  }
  const work = runWork(u, runId);
  if (event.type === 'run.position') {
    const problem = turnRegression(
      work.record.position?.payload.turn ?? 0,
      event.payload.turn,
    );
    if (problem !== null)
      throw new Error(`${event.type} on ${runId}: ${problem}`);
  }
  const record = recordAfter(work.record, event);
  work.record = record;

  let own: RunView;
  if (event.type === 'usage') {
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
    own = applyRunEvent(u, before, event, record);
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
  const next = { ...own, lastTimestamp, grants: record.grants ?? own.grants };
  if (!known || standing !== null) updateRun(u, next, known);
  else {
    if (next.usage !== before.usage) u.spend.add(runId);
    if (next.program !== before.program) u.activity.add(runId);
    setRun(u, next);
  }
  return true;
}

/** One transcript or lifecycle row onto a subscribed run's transcript. */
function applyTranscriptRow(u: Update, event: DisplayRow): boolean {
  const applied = u.view.transcriptSeq.get(event.aggregateId);
  if (
    applied === undefined ||
    (event.seq <= applied && event.commit !== u.transcriptCommit)
  )
    return false;
  const run = u.state.runs.get(event.aggregateId)?.run;
  if (!run) return false;
  const work = transcriptWork(u, run);
  const transcript = applyTranscriptEvent(run.transcript, work, event);
  if (event.seq > applied) {
    u.transcriptCommit = event.commit;
    u.view.transcriptSeq = writable(u, u.view.transcriptSeq).set(
      event.aggregateId,
      event.seq,
    );
  }
  // A filtered row still advances the run's seq. Keep the run and transcript
  // references stable when that row showed nothing.
  if (transcript === run.transcript) return true;
  const lastTimestamp = Math.max(run.lastTimestamp, event.at);
  setRun(u, withTranscript(work, { ...run, lastTimestamp }, transcript));
  return true;
}

/**
 * A deletion names the entire family. Remove it before updating any
 * surviving parent, so no child about to disappear is promoted to a root.
 * The lifecycle entry in `latest` still rejects a replayed start.
 */
function removeRuns(u: Update, removed: ReadonlySet<RunId>): void {
  // Removals inspect children, including those just linked by this batch.
  placeRuns(u);
  const { view, state } = u;
  const parents = new Set<RunId | null>();
  const orphans: RunId[] = [];
  for (const id of removed) {
    const run = u.state.runs.get(id)?.run;
    // A subscription can precede its start. Leave it ready for the first row.
    if (!run) continue;
    u.changed.add(id);
    state.runs.delete(id);
    u.activity.add(id);
    view.transcriptSeq = without(u, view.transcriptSeq, id);
    if (run.parentId === null || !removed.has(run.parentId))
      parents.add(run.parentId);
    for (const child of run.childIds)
      if (!removed.has(child)) orphans.push(child);
  }
  const kept = (ids: readonly RunId[]) => ids.filter((id) => !removed.has(id));
  for (const id of parents) {
    if (id === null) {
      view.order = kept(view.order);
    } else {
      const parent = runWork(u, id).run;
      setRun(u, { ...parent, childIds: kept(parent.childIds) });
      u.activity.add(id);
      u.spend.add(id);
    }
  }
  for (const id of orphans) link(u, runWork(u, id).run);
}

/** Changes of holder and requests affect a run's ancestors. A change of
 *  control affects the root's descendants. */
function applyLocal(
  u: Update,
  { runsHere, requests, controlledElsewhere = [] }: LocalSnapshot,
): void {
  if (controlledElsewhere.length || u.state.controlledElsewhere.size) {
    const next = new Set(controlledElsewhere);
    for (const id of u.state.controlledElsewhere)
      if (!next.has(id)) u.changed.add(id);
    for (const id of next)
      if (!u.state.controlledElsewhere.has(id)) u.changed.add(id);
    u.state.controlledElsewhere = next;
  }
  const previous = u.view.local;
  const held = new Map<RunId, boolean>();
  for (const id of runsHere) held.set(id, false);
  for (const { runId } of requests) if (held.has(runId)) held.set(runId, true);
  u.view.local = held;
  u.state.localRequests = requests;
  for (const id of previous.keys()) {
    if (held.has(id)) continue;
    const run = u.state.runs.get(id)?.run;
    if (run) updateRun(u, run, run);
  }
  for (const [id, waiting] of held) {
    if (waiting === previous.get(id)) continue;
    const run = u.state.runs.get(id)?.run;
    if (run) updateRun(u, run, run);
  }
}

/**
 * The transcript subscription set: an aggregate entering it gets its
 * `transcriptSeq` entry just before its first requested row. A run leaving it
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
      view.transcriptSeq = writable(u, view.transcriptSeq).set(
        id,
        Math.max(0, fromSeq - 1),
      );
  }
  for (const id of [...view.transcriptSeq.keys()]) {
    if (subscribed.has(id)) continue;
    view.transcriptSeq = without(u, view.transcriptSeq, id);
    const run = u.state.runs.get(id)?.run;
    if (!run) continue;
    runWork(u, run.id).transcript = undefined;
    setRun(u, { ...run, ...emptyRunTranscript() });
  }
}
