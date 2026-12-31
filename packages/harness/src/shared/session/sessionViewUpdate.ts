/**
 * Applies session events, live text chunks, the local runtime state and the
 * transcript subscriptions to a session's `SessionView`. Every process that
 * shows a session runs it; the transport carries the inputs, never the view.
 *
 * - Skips a listing fact (a row the cold listing also serves) older than one
 *   already applied for that run and type, whichever read delivered it.
 * - Builds transcripts only for open runs (those in the subscription set),
 *   and applies a sequence only when it is past the last complete read
 *   for that run.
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

import { Equal, HashMap, Record, Struct, type Types } from 'effect';
import {
  listingKeyOf,
  isTranscriptEvent,
  runIdentityName,
  EMPTY_USAGE,
  sumUsageStats,
  type RunId,
  type SessionSubscription,
  type SessionViewInput,
  type LocalSnapshot,
  type ModelRetry,
  type DisplayRow,
  type TranscriptSubscription,
  followUpKind,
  heldByStop,
  type FollowUpKind,
} from '@shared/schemas';
import { modelSelectionLabel } from '@shared/model/modelLabel';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import { compareByNewestCreationTime } from '@shared/runs/runOrdering';
import { followUpDisplay, isRemovable } from '@shared/subagentFollowup';
import { messageSender } from '@shared/transcript/projectTranscriptRow';
import { ownCopy, turnRegression } from './runRows';
import {
  NO_RUN_ROWS,
  loopOf,
  positionSinceActivation,
  recordAfter,
  standingAfter,
} from './runRowReads';
import { applyTranscriptEvent } from './transcriptUpdate';
import {
  applyLiveText,
  refreshTranscript,
  publishTranscript,
  type SelectedTranscript,
} from './transcriptReads';
import {
  emptyTranscript,
  emptyTranscriptIndexes,
  transcriptTail,
  type TranscriptWork,
} from './transcriptState';

import { runActions } from './runActions';
import {
  atTurnEnd,
  emptySessionView,
  hasOpenWork,
  isHeld,
  isInterrupted,
  isLive,
  runViewOf,
  waitsOnUser,
  emptyRollup,
  countChild,
} from './sessionView';
import type { RunRows } from './runRowsShape';
import type {
  QueuedMessage,
  SessionListing,
  SessionView,
  RunStanding,
  RunView,
} from './sessionView';

type EventInput = Extract<SessionViewInput, { _tag: 'event' }>;
type RunStartEvent = Extract<DisplayRow, { type: 'run.start' }>;

type Requests = SessionListing['requests'];
const NO_REQUESTS = Object.freeze([]);
const requestsByRun = new WeakMap<Requests, ReadonlyMap<RunId, Requests>>();

/** Compare each run's own queue. Removing one request and appending
 * another in the same frame can shift every global position. */
function indexRequests(before: Requests, after: Requests) {
  if (Equal.equals(before, after)) return;
  const groups = new Map(requestsByRun.get(before));
  const changed = new Set<RunId>();
  const seen = new Map<RunId, number>();
  for (const request of after) {
    const id = request.runId;
    const index = seen.get(id) ?? 0;
    if (!Equal.equals(groups.get(id)?.[index], request)) changed.add(id);
    seen.set(id, index + 1);
  }
  for (const [id, prior] of groups) {
    if (seen.get(id) !== prior.length) changed.add(id);
  }

  for (const id of changed) groups.delete(id);
  const next = Map.groupBy(
    after.filter(({ runId }) => changed.has(runId)),
    (r) => r.runId,
  );
  for (const [id, group] of next) groups.set(id, Object.freeze(group));
  requestsByRun.set(after, groups);
  return changed;
}

/** One run's pending requests in their original order. Unchanged groups
 *  keep their identity when another run receives a new request. */
export function requestsForRun(
  requests: SessionListing['requests'],
  id: RunId,
): SessionListing['requests'] {
  if (requests.length && !requestsByRun.has(requests))
    indexRequests(NO_REQUESTS, requests);
  return requestsByRun.get(requests)?.get(id) ?? NO_REQUESTS;
}

// A request can change while its task stays blocked on an answer.
// Neither listing needs to retain the other to identify that edit.
const edits = new WeakMap<
  SessionListing,
  WeakMap<SessionListing, ReadonlySet<RunId>>
>();

/**
 * IDs whose run or pending requests may have changed between two listings.
 * An iterable guarantees unchanged membership and parentage. On the first
 * read, a missed update or a change to the tree, rebuild from the view.
 */
export function changedRunIds(
  previous: SessionListing | undefined,
  view: SessionListing,
): Iterable<RunId> | undefined {
  if (!previous) return undefined;
  if (previous === view) return [];
  return edits.get(view)?.get(previous);
}

/** One session's view, and the state its updates keep beside it. */
export interface SessionViewUpdater {
  /** The current summary, from the same index as its record. */
  readonly run: (id: RunId) => RunView | undefined;
  /** The listing facts behind this view, including unavailable plugin facts. */
  readonly record: (id: RunId) => RunRows | undefined;
  /** A page of all runs, newest first, with the listing it came from. */
  readonly runPage: (
    offset: number,
    limit: number,
  ) => { readonly view: SessionListing; readonly page: readonly RunView[] };
  /** Restart a watch from the last complete read of each selected run. */
  readonly subscription: (ids: Iterable<RunId>) => SessionSubscription;
  /** The view after every input applied so far. */
  readonly current: () => SessionView;
  /**
   * Apply one input, or a batch in order, and return the new view: the
   * previous one when nothing changed. A throw leaves the updater's state
   * partly advanced, so its owner discards it.
   */
  readonly apply: (input: SessionViewInput | readonly SessionViewInput[]) => {
    readonly view: SessionView;
    /** Null when the batch changed nothing its readers watch. */
    readonly changes: ViewChanges | null;
  };
}

/** What a batch changed, for the readers that watch one part of the view. */
interface ViewChanges {
  /** The batch began another history, so nothing held before applies. */
  readonly reset: boolean;
  /** The runs whose summary, holder or requests changed. */
  readonly runs: ReadonlySet<RunId>;
  /** The runs whose transcript changed. */
  readonly transcripts: readonly RunId[];
  /** A holder, a request, or a held run or its tree's spending changed. */
  readonly activity: boolean;
  /** The runs to compare when a turn finished; empty means every run. Null
   *  when no turn did. */
  readonly turns: ReadonlySet<RunId> | null;
}

/** An updater over an empty, quiet view. */
export function makeSessionViewUpdater(): SessionViewUpdater {
  let view = emptySessionView();
  let state = emptySessionState();
  // The execution list interleaves all tasks and their children. Order
  // them on its first read; a later page reads each current summary.
  let ordered: RunWork[] | undefined;
  return {
    run: (id) => state.runs.get(id)?.run,
    record: (id) => state.runs.get(id)?.record,
    runPage: (offset, limit) => {
      if (offset >= state.runs.size) return { view: view.listing, page: [] };
      ordered ??= [...state.runs.values()].sort((a, b) =>
        compareByNewestCreationTime(a.run, b.run),
      );
      return {
        view: view.listing,
        page: ordered.slice(offset, offset + limit).map((work) => work.run),
      };
    },
    subscription: (ids) => ({
      cursor: view.cursor,
      revision: state.local.revision,
      aggregates: Array.from(ids, (id) => ({
        id,
        fromSeq: (state.transcripts.get(id)?.seq ?? -1) + 1,
      })),
    }),
    current: () => view,
    apply: (input) => {
      const batch = '_tag' in input ? [input] : input;
      const first = batch[0];
      if (
        batch.length === 1 &&
        first?._tag === 'drained' &&
        !state.removed.size
      ) {
        view = { ...view, cursor: first.cursor };
        return { view, changes: null };
      }
      // A new history arrives as one complete replay. None of the old
      // sequence numbers, listing keys or cached pages apply to it.
      const reset =
        state.hasListing &&
        first?._tag === 'local' &&
        (first.historyId !== state.local.historyId ||
          first.revision !== state.local.revision);
      if (reset) {
        state = emptySessionState();
        view = emptySessionView();
        ordered = undefined;
      }
      const u: Update = {
        view: { ...view },
        state,
        owned: new WeakSet(),
        changed: new Set(),
        local: new Set(),
        transcripts: new Map(),
        activity: new Set(),
        spend: new Set(),
        queues: new Map(),
        liveActivity: false,
        finished: false,
      };
      const previousLocal = state.local;
      let changed = false;
      for (const each of batch) {
        if (applyInput(u, each)) changed = true;
      }
      if (!changed) return { view, changes: null };
      const previous = view.listing;
      for (const [work, queue] of u.queues) {
        const { pausedAt, end } = work.record;
        const cutThrough = end && end.outcome !== 'completed' ? end.commit : 0;
        const pending = [...queue.values()];
        // What a person's Stop holds back waits for them, as a message
        // queued before an end that did not complete does.
        const queuedFollowUps = pending.map(({ commit, kind, message }) =>
          commit <= cutThrough || heldByStop(kind, commit, pausedAt)
            ? { ...message, interrupted: true as const }
            : message,
        );
        // A message queued after the suggestions hides them until it is
        // taken back: a cold read then finds neither of its rows.
        const { suggested } = work;
        const suggestedFollowUps =
          suggested && pending.every(({ commit }) => commit < suggested.commit)
            ? suggested.messages
            : NO_SUGGESTIONS;
        work.run = { ...work.run, queuedFollowUps, suggestedFollowUps };
        if (!queue.size) work.queue = undefined;
      }
      // Publish one transcript and one summary per affected run, even
      // when the batch contains the entire conversation.
      const { transcripts } = u;
      if (transcripts.size) {
        const entries = HashMap.beginMutation(view.transcripts);
        for (const [id, change] of transcripts) {
          const selected = state.transcripts.get(id);
          if (!selected) {
            HashMap.remove(entries, id);
            continue;
          }
          const run = change === 'summary' && state.runs.get(id)?.run;
          if (run) {
            const next = publishTranscript(selected, run, turnIsOver(run));
            if (next !== run) setRun(u, next);
          }
          HashMap.set(entries, id, selected.content);
        }
        u.view.transcripts = HashMap.endMutation(entries);
      }
      placeRuns(u);
      const membershipChanged =
        u.additions !== undefined ||
        state.runs.size !== HashMap.size(previous.runs);
      if (membershipChanged) ordered = undefined;
      const controlledByPeer = (run: RunView) =>
        state.controlledElsewhere.has(run.rootId);
      // Requests can arrive before their runs. Publish the ones this client
      // can answer once the batch has established each run's conversation.
      if (
        (state.local.requests.length || previous.requests.length) &&
        (state.local !== previousLocal || membershipChanged)
      ) {
        const requests = state.local.requests.filter(({ runId }) => {
          const run = state.runs.get(runId)?.run;
          return run && !controlledByPeer(run);
        });
        const affected = indexRequests(previous.requests, requests);
        if (affected) {
          for (const id of affected) {
            u.local.add(id);
            u.activity.add(id);
          }
          editListing(u).requests = requests;
        }
      }
      if (u.activity.size || u.spend.size) updateTotals(u, previous);
      if (u.changed.size) {
        // When most of a project disappeared, publish the survivors.
        const rebuild = state.runs.size < u.changed.size;
        editListing(u).runs = HashMap.mutate(
          rebuild ? HashMap.empty<RunId, RunView>() : previous.runs,
          (runs) => {
            for (const id of rebuild ? state.runs.keys() : u.changed) {
              const work = state.runs.get(id);
              if (!work) {
                HashMap.remove(runs, id);
                continue;
              }
              const { run } = work;
              const controlledElsewhere = controlledByPeer(run);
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
      view = u.view;
      for (const id of u.local) u.changed.add(id);
      if (!membershipChanged && view.listing !== previous)
        edits.set(view.listing, new WeakMap([[previous, u.changed]]));
      return {
        view,
        changes: {
          reset,
          runs: u.changed,
          activity:
            u.local.size > 0 ||
            (view.listing.local.size > 0 &&
              (u.liveActivity || membershipChanged)),
          transcripts: [...transcripts.keys()],
          // A replay of every turn needs no second copy of the session's ids.
          turns: u.finished
            ? u.activity.size < state.runs.size
              ? u.activity
              : new Set<RunId>()
            : null,
        },
      };
    },
  };
}

function applyInput(u: Update, input: SessionViewInput): boolean {
  switch (input._tag) {
    case 'event':
      return applyEvent(u, input);
    case 'chunk': {
      const run = u.state.runs.get(input.runId)?.run;
      if (!run) return false;
      const selected = u.state.transcripts.get(run.id);
      if (!selected) return false;
      const next = applyLiveText(
        run,
        transcriptWork(u, run, selected),
        selected.content,
        input,
      );
      if (!next) return false;
      selected.content = next;
      // Further text in an open row leaves the summary intact.
      // An earlier change in this batch may still require it.
      if (transcriptTail(next).base === next) summaryChanged(u, run.id);
      else if (!u.transcripts.has(run.id)) u.transcripts.set(run.id, 'text');
      return true;
    }
    case 'local':
      return applyLocal(u, input);
    case 'subscriptions':
      applySubscriptions(u, input.set);
      return true;
    case 'drained':
      if (u.state.hasListing) u.state.removed.clear();
      u.view.cursor = input.cursor;
      return true;
    case 'replay.complete': {
      // The tail may repeat the last transcript row of the replay.
      u.transcriptCommit = undefined;
      // A collected run and a consumed message both disappear from
      // the listing. Neither needs its closing row to be read again.
      const missing = new Set<RunId>();
      const { listed } = u.state;
      for (const [id, work] of u.state.runs) {
        if (!listed.has(id)) missing.add(id);
        else if (work.queue)
          for (const key of work.queue.keys()) {
            if (listed.has(deliveryKey(id, key))) continue;
            work.queue.delete(key);
            queueChanged(u, work, work.queue);
            u.changed.add(id);
          }
      }
      if (missing.size) removeRuns(u, missing);
      u.state.listed.clear();
      u.state.hasListing = true;
      return true;
    }
  }
}

/** Process children before parents. A charge changes spend, while a
 *  holder, a request or a turn changes activity. Only the corresponding
 *  calculation travels up the tree. */
function updateTotals(u: Update, previous: SessionListing): void {
  const { view, activity, spend } = u;
  const rollup = { ...previous.rollup };
  const counts = new Map<RunId, ReturnType<typeof emptyRollup>>();
  const count = (run: RunView, delta: 1 | -1) => {
    if (waitsOnUser(run)) rollup.waiting += delta;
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
      totals = structuredClone(parent.run.rollup);
      counts.set(id, totals);
    }
    countChild(totals, run, delta);
    if (run.approval !== 'none') parent.childApprovals += delta;
    activity.add(id);
  };
  const setCap = (id: RunId, reached: boolean) => {
    if (reached === view.listing.atCap.has(id)) return;
    const caps = ownCopy(u.owned, view.listing.atCap, (held) => new Set(held));
    if (reached) caps.add(id);
    else caps.delete(id);
    editListing(u).atCap = caps;
  };
  const ids = new Set([...activity, ...spend]);
  const changed: RunWork[] = [];
  for (const id of ids) {
    const work = u.state.runs.get(id);
    if (!work || u.additions) {
      // A replacement may be shallower than the parent that lost it.
      // Remove the previous run before visiting any surviving parent.
      const removed = runViewOf(previous, id);
      if (removed && removed.createdAt !== work?.run.createdAt)
        count(removed, -1);
    }
    if (!work) {
      setCap(id, false);
      continue;
    }
    changed.push(work);
    if (work.run.parentId !== null) ids.add(work.run.parentId);
  }
  for (const work of changed.sort((a, b) => b.depth - a.depth)) {
    const { run } = work;
    const { id, parentId } = run;
    if (!activity.has(id) && !spend.has(id)) continue;
    let next = run;
    if (activity.has(id)) {
      const before = runViewOf(previous, id);
      next = withActivity(u, run, counts.get(id) ?? run.rollup);
      if (next !== before) {
        if (before?.createdAt === run.createdAt) count(before, -1);
        count(next, 1);
      }
    }
    if (spend.has(id)) {
      let treeUsage = run.usage;
      if (run.childIds.length) {
        const items = [run.usage];
        work.children ??= run.childIds.map((id) => runWork(u, id));
        for (const child of work.children) {
          const usage = child.run.treeUsage;
          if (usage !== EMPTY_USAGE) items.push(usage);
        }
        treeUsage = sumUsageStats(items);
      }
      if (!Equal.equals(treeUsage, run.treeUsage)) {
        next = { ...next, treeUsage };
        // A child can outlive its parent. While held, it contributes
        // the whole tree's spending, even charges to finished siblings.
        if (parentId !== null) spend.add(parentId);
        else if (isHeld(next) || next.rollup.open > 0) u.liveActivity = true;
      }
    }
    setCap(
      id,
      next.maxCostUsd !== null &&
        hasOpenWork(next) &&
        next.treeUsage.cost >= next.maxCostUsd,
    );
    if (next !== run) setRun(u, next);
  }
  if (!Equal.equals(rollup, view.listing.rollup))
    editListing(u).rollup = rollup;
}

// ---------------------------------------------------------------------------
// State kept beside the view
// ---------------------------------------------------------------------------

/** Pending display entries, indexed by delivery id in insertion order. */
type PendingQueue = Map<
  string,
  { commit: number; kind: FollowUpKind; message: QueuedMessage }
>;

/** What the updates keep for one run beside its `RunView`. */
interface RunWork {
  /** Latest version, published once after all rows of the batch. */
  run: RunView;
  /** Totals visit the deepest runs first. */
  depth: number;
  /** Child references in childIds order. Their runs can change, so the
   *  next charge reads the current amounts in the same order as a replay. */
  children?: RunWork[];
  /** The run's record (`recordAfter`): where its loop stands, its
   *  configuration, title, grants and plugin facts, and what its end left
   *  are read off it (`readRecord`), so the view replays no record row into
   *  a copy of its own. */
  record: RunRows;
  /** The newest commit of each listing fact in this run. */
  latest?: Map<string, number>;
  queue?: PendingQueue;
  /** The next steps its agent offered last, until its loop goes on. */
  suggested?: Extract<DisplayRow, { type: 'followup.suggested' }>;
  /** Number of children whose subtree has a pending approval. This
   *  survives a request on the parent that hides the child's request. */
  childApprovals: number;
  /** The current turn's start as the rows record it: the `since` of a
   *  running standing, kept while the run's holder is not yet known. */
  turnStartedAt: number | null;
}

/** What one session's updates keep beside its view, never on it. */
interface SessionState {
  /** A new watch repeats the local snapshot, including requests awaiting a run. */
  local: LocalSnapshot;
  /** The model calls waiting to be sent again, by run. */
  retrying: ReadonlyMap<RunId, ModelRetry>;
  /** The conversation roots another client controls. */
  controlledElsewhere: ReadonlySet<RunId>;
  /** Runs and pending deliveries named by this listing. */
  readonly listed: Set<string>;
  /** Each run the view holds, from its `run.start` to its removal. */
  readonly runs: Map<RunId, RunWork>;
  /** A watch can subscribe before a run starts and outlive its removal. */
  readonly transcripts: Map<RunId, SelectedTranscript>;
  readonly lookupRun: (id: string, uid?: string) => RunView | undefined;
  /** A cursor covers the entire listing only after the first replay.
   *  Until then a reader can still open an older task for the first time. */
  hasListing: boolean;
  /** Removals a partially read batch can repeat before the next cursor. */
  readonly removed: Map<RunId, number>;
}

function emptySessionState(): SessionState {
  const runs = new Map<RunId, RunWork>();
  const byName: ReadonlyMap<string, RunWork> = runs;
  return {
    local: { runsHere: [], requests: [] },
    retrying: new Map(),
    controlledElsewhere: new Set(),
    listed: new Set(),
    transcripts: new Map(),
    runs,
    lookupRun: (id, uid) => {
      const work = byName.get(id);
      return uid === undefined || work?.record.start?.uid === uid
        ? work?.run
        : undefined;
    },
    hasListing: false,
    removed: new Map(),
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
  /** Local holders can precede their run and requests can change while
   *  the same run remains blocked on an answer. */
  readonly local: Set<RunId>;
  /** What of each run's transcript changed. Text can change without
   *  changing the summary of the run. */
  readonly transcripts: Map<RunId, 'summary' | 'text'>;
  /** The two independent totals that can change in a batch. */
  readonly activity: Set<RunId>;
  liveActivity: boolean;
  finished: boolean;
  readonly spend: Set<RunId>;
  /** A turn can consume the whole queue. Publish one list per changed run. */
  readonly queues: Map<RunWork, PendingQueue>;
  /** New roots and children, grouped by the list they join. Placing them
   *  empties it, so absent, not empty, means the batch linked no run. */
  additions?: Map<RunId | null, RunId[]>;
  /** One stored commit can show several rows together in this batch. */
  transcriptCommit?: number;
  /** The containers this `apply` call created, written in place. Any other
   *  belongs to a view already returned and is copied on its first write. */
  readonly owned: WeakSet<object>;
}

/** The run's transcript changed in a way its summary shows. */
function summaryChanged(u: Update, id: RunId): void {
  u.transcripts.set(id, 'summary');
}

function queueChanged(u: Update, work: RunWork, queue: PendingQueue): void {
  u.queues.set(work, queue);
}

function editListing(u: Update): Types.Mutable<SessionListing> {
  const listing = ownCopy(u.owned, u.view.listing, (held) => ({ ...held }));
  u.view.listing = listing;
  return listing;
}

function setRun(u: Update, run: RunView): void {
  const work = runWork(u, run.id);
  if (work.run.childIds !== run.childIds) work.children = undefined;
  work.run = run;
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
function transcriptWork(
  u: Update,
  run: RunView,
  selected: SelectedTranscript,
): TranscriptWork {
  return {
    ix: (selected.ix ??= emptyTranscriptIndexes()),
    owned: u.owned,
    lookupRun: u.state.lookupRun,
    interrupted: turnIsOver(run),
  };
}

// ---------------------------------------------------------------------------
// Run construction
// ---------------------------------------------------------------------------

// Shared by every run view without one, so frozen.
const NO_SUGGESTIONS: RunView['suggestedFollowUps'] = Object.freeze([]);

/** The listing keys (`listingKeyOf`) of rows about a run, not work of it. */
const ASIDE_KEYS = [
  'run.description/model',
  'run.description/user',
  'followup.suggested',
] as const;

/** Fields that live only as long as the subscription. The latest line
 *  stays on the listing after the transcript closes. */
const emptyRunTranscript = () => ({
  toolCalls: 0,
  thinkingActive: false,
  compactingActive: false,
});

/** The run as its `run.start` creates it, before the local snapshot applies. */
function createRun(u: Update, event: RunStartEvent): RunWork {
  const id = event.aggregateId;
  const label = runIdentityName(event.identity);
  // A missing or self-referential launcher is absent before insertion.
  const parent = event.parent ? u.state.runs.get(event.parent.id) : undefined;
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
    standing: INTERRUPTED,
    retrying: u.state.retrying.get(id) ?? null,
    controlledElsewhere: false,
    statusNotice: null,
    createdAt: event.commit,
    activation: null,
    launchedAt: event.at,
    lastTimestamp: event.at,
    turn: null,
    takesFollowUps: event.takesFollowUps,
    queuedFollowUps: [],
    grants: event.grants,
    context: null,
    parentId: parent?.run.id ?? null,
    rootId: parent?.run.rootId ?? id,
    launch:
      event.parent === null
        ? null
        : {
            card: event.parent.call?.card ?? null,
            stageId: event.stageId,
          },
    forkedFrom:
      event.provenance === null
        ? null
        : { id: event.provenance.from.id, at: event.provenance.at },
    finishedTurn: null,
    childIds: [],
    rollup: emptyRollup(),
    approval: 'none',
    actions: [],
    usage: EMPTY_USAGE,
    treeUsage: EMPTY_USAGE,
    maxCostUsd: event.maxCostUsd,
    latestLine: null,
    resultPreview: null,
    suggestedFollowUps: NO_SUGGESTIONS,
    ...emptyRunTranscript(),
  };
  const work: RunWork = {
    run,
    depth: parent ? parent.depth + 1 : 0,
    record: NO_RUN_ROWS,
    childApprovals: 0,
    turnStartedAt: null,
  };
  u.state.runs.set(id, work);
  return work;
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
    const listed = added
      .reverse()
      .concat(parent?.childIds ?? u.view.listing.order);
    if (
      added.some((child, i) => {
        const after = listed[i + 1];
        return after !== undefined && compare(child, after) > 0;
      })
    )
      listed.sort(compare);
    if (parent) setRun(u, { ...parent, childIds: listed });
    else editListing(u).order = listed;
  }
  u.additions.clear();
}

// ---------------------------------------------------------------------------
// Derived per-run facts
// ---------------------------------------------------------------------------

// Shared by every run view the updater publishes, so frozen.
const CREATED: RunStanding = Object.freeze({ kind: 'created' });
const INTERRUPTED: RunStanding = Object.freeze({ kind: 'interrupted' });
const STOPPED: RunStanding = Object.freeze({
  kind: 'interrupted',
  stopped: true,
});

/** Where the run stands, from where its record leaves its loop (`loopOf`)
 *  and whether the process holds it (`asking` while it asks for a decision,
 *  absent when nobody here holds it). An end outranks the holder, a wait is
 *  a wait whoever holds it, and anything else nobody holds is interrupted. */
function standingOf(work: RunWork, asking: boolean | undefined): RunStanding {
  const { position, outcome, failed } = loopOf(work.record);
  if (outcome !== null) return { kind: 'ended', outcome };
  // A Stop with no end is a stop whose process exited before it finished,
  // wherever its loop stood. One that reached the run between turns reads
  // as stopped too, not as waiting, so its failed turn is not sent again.
  if (asking === undefined && work.record.stop !== null) return STOPPED;
  if (position === 'waiting')
    return {
      kind: 'waiting',
      held: asking !== undefined,
      ...(failed && { failed }),
    };
  if (asking === undefined) return INTERRUPTED;
  if (position === 'ready') return CREATED;
  return { kind: 'running', since: asking ? null : work.turnStartedAt };
}

/** Whether no turn is open: it ended, or was cut. */
const turnIsOver = (run: RunView): boolean =>
  atTurnEnd(run) || isInterrupted(run);

/** Apply the holder and turn boundary in input order: a subsequent
 *  transcript row must already know whether the run is interrupted. */
function updateRun(u: Update, run: RunView, before: RunView | undefined): void {
  const asking = u.view.listing.local.get(run.id);
  const standing = standingOf(runWork(u, run.id), asking);
  const next: RunView = Equal.equals(run.standing, standing)
    ? run
    : { ...run, standing };
  // An interrupted run can restart under the same id between two local
  // snapshots. Its standing can remain unchanged.
  u.liveActivity ||=
    asking !== undefined &&
    (before === undefined ||
      before.standing.kind !== standing.kind ||
      isHeld(before) !== isHeld(next) ||
      before.activation !== run.activation);
  u.activity.add(run.id);
  // The next end after leaving a wait belongs to a different turn, even
  // if the run has no further wait before it ends.
  if (atTurnEnd(next) || (before && atTurnEnd(before))) u.finished = true;
  if (next === before) return;
  if (!before) return link(u, next);
  setRun(u, next);
  if (turnIsOver(before) === turnIsOver(next)) return;
  const selected = u.state.transcripts.get(run.id);
  if (!selected?.ix?.live.size && !selected?.ix?.compactions.size) return;
  // Losing the holder writes no row. Repaint any open cards and include
  // an interrupted answer in the summary, even when its text did not change.
  selected.content = refreshTranscript(
    transcriptWork(u, next, selected),
    selected.content,
  );
  summaryChanged(u, run.id);
}

/** A pending request pauses the timer for every client. Only the client
 *  that can answer it needs to alert the user. */
function withActivity(
  u: Update,
  run: RunView,
  rollup: RunView['rollup'],
): RunView {
  const work = runWork(u, run.id);
  const waiting = isHeld(run) && u.view.listing.local.get(run.id) === true;
  let approval: RunView['approval'] = 'none';
  if (waiting && requestsForRun(u.view.listing.requests, run.id).length)
    approval = 'own';
  else if (work.childApprovals > 0) approval = 'descendant';
  // The result its end lost (a `result-lost` error), whatever its outcome:
  // its record holds no end once an activation started it over.
  const { end } = work.record;
  const statusNotice =
    end?.error?.kind === 'result-lost' ? end.error.message : null;
  const derived = {
    approval,
    actions: runActions(run),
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
// Durable events
// ---------------------------------------------------------------------------

/** What the event changes on its own run, whose `record` already holds it
 *  (topology, session-level fields and the transcript are the caller's). */
function applyRunEvent(
  u: Update,
  work: RunWork,
  { event, read }: EventInput,
): Types.Mutable<RunView> {
  const run = { ...work.run };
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
    case 'followup.paused':
    case 'run.end':
    case 'run.config':
    case 'plugin.fact':
    case 'run.description':
      // `applyEvent` creates and removes the run and reads what a record
      // row says off the record (`readRecord`); the rest change the
      // transcript or session-level fields, and a stop's interruption
      // reaches the view as the end it leads to.
      return run;
    case 'usage':
      // The listing supplies a total through its commit. A later row
      // from any other read contributes one turn.
      run.usage =
        read === 'listing'
          ? event.usage
          : sumUsageStats([run.usage, event.usage]);
      return run;
    case 'run.activate':
      // Every activation (the launch, a resume, a follow-up) sets the run
      // running (its record's `loopOf`), which clears its outcome; the
      // tool-call count carries over. Its turn starts here (`applyEvent`).
      run.activation = event.commit;
      work.suggested = undefined;
      run.suggestedFollowUps = NO_SUGGESTIONS;
      return run;
    case 'run.position':
      work.suggested = undefined;
      run.suggestedFollowUps = NO_SUGGESTIONS;
      if (event.payload.at === 'waiting') run.finishedTurn = event.payload.turn;
      return run;
    case 'followup.queued':
    case 'followup.consumed': {
      const queue: PendingQueue = (work.queue ??= new Map());
      const { followUpId } = event;
      if (event.type === 'followup.queued') {
        const { content, holdUntil } = event;
        const { from } = content;
        const sender = messageSender(from, u.state.lookupRun);
        const { media, skills } = 'text' in content ? content : {};
        queue.set(followUpId, {
          commit: event.commit,
          kind: followUpKind(content),
          message: {
            followUpId,
            text: followUpDisplay(content),
            ...(sender && { sender }),
            ...(media?.length && { media }),
            ...(skills?.length && { skills }),
            ...(from.kind === 'self' && { due: from.due }),
            ...(holdUntil && { holdUntil }),
            ...(isRemovable(content) && { removable: true as const }),
          },
        });
      } else queue.delete(followUpId);
      queueChanged(u, work, queue);
      return run;
    }
    case 'followup.suggested':
      work.suggested = event;
      run.suggestedFollowUps = event.messages;
      return run;
    case 'context.state':
      run.context = {
        inputTokens: event.inputTokens,
        contextWindow: event.contextWindow,
        utilizationPercent: roundedUtilizationPercent(
          event.inputTokens,
          event.contextWindow,
        ),
      };
      return run;
  }
}

/** What the run's record (`recordAfter`) says of it, read off the record
 *  whenever a row changed it (from `before`): where its loop stepped, its
 *  grants, its plugin facts, its configuration and its title. */
function readRecord(
  run: Types.Mutable<RunView>,
  record: RunRows,
  before: RunRows,
): void {
  const { launch, title, grants, facts } = record;
  if (grants !== null) run.grants = grants;
  if (facts !== before.facts)
    run.facts = Record.map(facts, ({ value }) => value);
  run.turn = positionSinceActivation(record)?.payload.turn ?? null;
  run.description = title?.description ?? null;
  const config = launch?.config;
  // Only root conversations get automatic titles. For a delegated task use
  // the assignment, respecting any redaction in its display text.
  const assignment =
    run.launch !== null &&
    run.identity.kind === 'agent' &&
    config !== undefined &&
    'assignment' in config
      ? config.assignment
      : '';
  run.title = run.description || assignment || run.label;
  if (config === undefined) return;
  // A process has no model; any other run is on its newest config's.
  run.model =
    run.identity.kind === 'process' ? null : (config.model ?? run.model);
  if ('messageSource' in config) run.messageSource = config.messageSource;
  run.command =
    run.identity.kind === 'process' && 'instruction' in config
      ? config.instruction
      : null;
  run.inputFiles = 'inputFiles' in config ? config.inputFiles : [];
  // Trimmed, as its launch reads it (`parseWorkingDirectory`).
  run.workingDirectory = config.workingDirectory?.trim() || null;
  run.program = 'program' in config ? config.program : null;
  run.modelLabel =
    run.model === null || run.identity.kind === 'script' || run.program
      ? null
      : modelSelectionLabel(run.model);
}

/** Attach a new run or promote a surviving child of a removed parent. */
function link(u: Update, run: RunView): void {
  const additions = (u.additions ??= new Map<RunId | null, RunId[]>());
  const added = additions.get(run.parentId);
  if (added) added.push(run.id);
  else additions.set(run.parentId, [run.id]);
  setRun(u, run);
}

// A run id cannot contain a slash.
const deliveryKey = (runId: RunId, id: string) => `${runId}/${id}`;

/** Apply one durable event. Returns whether it changed anything. */
function applyEvent(u: Update, input: EventInput): boolean {
  const { event, read } = input;
  const runId = event.aggregateId;
  if (
    read === 'all' &&
    u.state.hasListing &&
    event.commit <= u.view.cursor &&
    (event.type === 'run.start' || event.type === 'run.removed')
  )
    return false;
  if (event.type === 'run.removed') {
    const { removed } = u.state;
    const ids = new Set(event.runIds).add(runId);
    for (const id of ids) {
      const latest = u.state.runs.get(id)?.run.createdAt ?? removed.get(id);
      if (latest !== undefined && event.commit <= latest) ids.delete(id);
      else removed.set(id, event.commit);
    }
    if (!ids.size) return false;
    removeRuns(u, ids);
    return true;
  }
  const existing = u.state.runs.get(runId);
  // A reused id begins a new sequence. An earlier run can have higher
  // sequence numbers, but its commits all precede this start.
  if (existing && event.commit < existing.run.createdAt) return false;
  const standing = standingAfter(event);
  const transcriptChanged =
    existing &&
    read !== 'listing' &&
    (isTranscriptEvent(event) ||
      standing !== null ||
      event.type === 'followup.suggested')
      ? applyTranscriptRow(u, existing.run, event)
      : false;
  const listingType = listingKeyOf(event);
  if (listingType === null) return transcriptChanged;
  const { listed } = u.state;
  const starts = event.type === 'run.start';
  const newest = starts
    ? (existing?.run.createdAt ?? u.state.removed.get(runId))
    : existing?.latest?.get(listingType);
  if (read === 'listing') {
    if (event.type === 'run.start') listed.add(runId);
    if (event.type === 'followup.queued')
      listed.add(deliveryKey(runId, event.followUpId));
  }
  // The pending key names one delivery. Once seen, even a replay after
  // consumption cannot put it back in the queue.
  if (
    newest !== undefined &&
    (event.commit <= newest || event.type === 'followup.queued')
  )
    return transcriptChanged;

  // A newer start under the same id belongs to a different run.
  if (starts && existing) removeRuns(u, new Set([runId]));
  const work = starts ? createRun(u, event) : existing;
  if (!work) return false;
  if (!starts) {
    const latest: Map<string, number> = (work.latest ??= new Map());
    latest.set(listingType, event.commit);
  }
  if (event.type === 'run.position') {
    const problem = turnRegression(
      work.record.position?.payload.turn ?? 0,
      event.payload.turn,
    );
    if (problem !== null)
      throw new Error(`${event.type} on ${runId}: ${problem}`);
  }
  const before = work.run;
  const recorded = work.record;
  work.record = recordAfter(recorded, event);
  if (
    work.queue &&
    (recorded.pausedAt !== work.record.pausedAt ||
      recorded.end !== work.record.end)
  )
    queueChanged(u, work, work.queue);
  const next = applyRunEvent(u, work, input);
  if (work.record !== recorded) readRecord(next, work.record, recorded);
  // An activation starts its own clock even after an interrupted turn.
  if (event.type === 'run.activate') work.turnStartedAt = null;
  if (standing !== null) {
    work.turnStartedAt =
      standing.position === 'running' ? (work.turnStartedAt ?? event.at) : null;
  }
  // A later read can repeat older rows without moving the clock back.
  // A title and the suggested messages are about the run, not work of it:
  // one that lands after the answer was read must not mark the run unread.
  // Neither must its charge, which shares its commit.
  if (!ASIDE_KEYS.some((key) => work.latest?.get(key) === event.commit))
    next.lastTimestamp = Math.max(before.lastTimestamp, event.at);
  // A Stop leaves the loop where it was, but an ownerless run's standing
  // reads it (`standingOf`), so it refreshes the run too.
  if (starts || standing !== null || recorded.stop !== work.record.stop)
    updateRun(u, next, starts ? undefined : before);
  else {
    if (next.usage !== before.usage) u.spend.add(runId);
    if (next.program !== before.program) u.activity.add(runId);
    setRun(u, next);
  }
  return true;
}

/** One transcript or lifecycle row onto a subscribed run's transcript. */
function applyTranscriptRow(
  u: Update,
  run: RunView,
  event: DisplayRow,
): boolean {
  const id = event.aggregateId;
  const selected = u.state.transcripts.get(id);
  if (
    !selected ||
    (event.seq <= selected.seq && event.commit !== u.transcriptCommit)
  )
    return false;
  if (event.seq > selected.seq) {
    u.transcriptCommit = event.commit;
    selected.seq = event.seq;
  }
  const next = applyTranscriptEvent(
    selected.content,
    transcriptWork(u, run, selected),
    event,
  );
  // A filtered row advances the sequence without touching any visible state.
  if (next === selected.content) return true;
  selected.content = next;
  summaryChanged(u, id);
  if (
    event.type !== 'run.description' &&
    event.type !== 'followup.suggested' &&
    event.at > run.lastTimestamp
  ) {
    const changed = ownCopy(u.owned, run, (held) => ({ ...held }));
    changed.lastTimestamp = event.at;
    if (changed !== run) setRun(u, changed);
  }
  return true;
}

/**
 * A deletion names the entire family. Remove it before updating any
 * surviving parent, so no child about to disappear is promoted to a root.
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
    // The selection can outlive a run. Another start under this id
    // must read its own transcript from the beginning.
    if (state.transcripts.has(id)) {
      state.transcripts.set(id, { seq: 0, content: emptyTranscript() });
      summaryChanged(u, id);
    }
    if (run.parentId === null || !removed.has(run.parentId))
      parents.add(run.parentId);
    for (const child of run.childIds)
      if (!removed.has(child)) orphans.push(child);
  }
  const kept = (ids: readonly RunId[]) => ids.filter((id) => !removed.has(id));
  for (const id of parents) {
    if (id === null) {
      editListing(u).order = kept(view.listing.order);
    } else {
      const parent = runWork(u, id).run;
      setRun(u, { ...parent, childIds: kept(parent.childIds) });
      u.activity.add(id);
      u.spend.add(id);
    }
  }
  for (const id of orphans) {
    const root = runWork(u, id);
    link(u, { ...root.run, parentId: null, rootId: id });
    // Promotion shortens every path in the branch by the same amount.
    const offset = root.depth;
    root.depth = 0;
    const children = [...root.run.childIds];
    for (const child of children) {
      const work = runWork(u, child);
      setRun(u, { ...work.run, rootId: id });
      work.depth -= offset;
      for (const next of work.run.childIds) children.push(next);
    }
  }
}

/** Changes of holder and requests affect a run's ancestors. A change of
 *  control affects the root's descendants. */
function applyLocal(u: Update, local: LocalSnapshot): boolean {
  const prior = u.state.local;
  if (Equal.equals(local, prior)) return false;
  u.state.local = local;
  u.view.historyId = local.historyId;
  const { runsHere, requests, retrying = [], controlledElsewhere = [] } = local;
  if (retrying.length || u.state.retrying.size) {
    const known = u.state.retrying;
    const next = new Map(retrying.map((retry) => [retry.runId, retry]));
    u.state.retrying = next;
    for (const id of new Set([...known.keys(), ...next.keys()])) {
      const run = u.state.runs.get(id)?.run;
      const retry = next.get(id) ?? null;
      if (run && !Equal.equals(run.retrying, retry))
        setRun(u, { ...run, retrying: retry });
    }
  }
  if (controlledElsewhere.length || u.state.controlledElsewhere.size) {
    const next = new Set(controlledElsewhere);
    for (const id of u.state.controlledElsewhere)
      if (!next.has(id)) u.changed.add(id);
    for (const id of next)
      if (!u.state.controlledElsewhere.has(id)) u.changed.add(id);
    u.state.controlledElsewhere = next;
  }
  const previous = u.view.listing.local;
  const asking = new Set(requests.map(({ runId }) => runId));
  if (
    Equal.equals(prior.runsHere, runsHere) &&
    runsHere.every((id) => previous.get(id) === asking.has(id))
  )
    return true;
  const held = new Map<RunId, boolean>();
  for (const id of runsHere) held.set(id, asking.has(id));
  editListing(u).local = held;
  const released = [...previous.keys()].filter((id) => !held.has(id));
  for (const id of [...released, ...held.keys()]) {
    if (held.get(id) === previous.get(id)) continue;
    const run = u.state.runs.get(id)?.run;
    u.local.add(id);
    if (run) updateRun(u, run, run);
  }
  return true;
}

/** A subscription can precede the run. Closing it releases the transcript
 * and its working state, keeping the last headline on the listing. */
function applySubscriptions(
  u: Update,
  set: readonly TranscriptSubscription[],
): void {
  const { view, state } = u;
  const subscribed = new Set<RunId>();
  for (const { id, fromSeq } of set) {
    subscribed.add(id);
    if (state.transcripts.has(id)) continue;
    state.transcripts.set(id, {
      seq: Math.max(0, fromSeq - 1),
      content: emptyTranscript(),
    });
    summaryChanged(u, id);
  }
  for (const [id, selected] of state.transcripts) {
    if (subscribed.has(id)) continue;
    state.transcripts.delete(id);
    summaryChanged(u, id);
    const run = state.runs.get(id)?.run;
    if (!run) continue;
    const { latestLine } = publishTranscript(selected, run, turnIsOver(run));
    if (
      run.toolCalls ||
      run.thinkingActive ||
      run.compactingActive ||
      latestLine !== run.latestLine
    )
      setRun(u, { ...run, latestLine, ...emptyRunTranscript() });
  }
  view.subscriptions = subscribed;
}
