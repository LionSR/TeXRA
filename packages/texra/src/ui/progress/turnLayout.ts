/**
 * How the conversation groups a run's transcript for reading: a finished
 * turn's intermediate work stands behind one "Worked for …" line, leaving
 * the message, the edits it made and its answer, consecutive tool calls
 * read as one sentence, and a turn of several file changes names the files
 * it changed. All are computed from the rows; which groups are open is the
 * surface's.
 */
import {
  childRunOf,
  transcriptPrefix,
  transcriptTimeline,
  type StreamingTextRow,
  type TimelineEntry,
  type ToolFileSection,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';
import type { TranscriptView } from '@texra-ai/worldline/schemas';
import type { ToolRunClause, ToolRunCounts } from '@ui/copy/toolRun';
import { fileChanges } from './fileChanges';

export type DisplayRow = TranscriptRow & {
  readonly priorThoughts?: {
    readonly text: string;
    readonly last: StreamingTextRow;
  };
};
type Entry = TimelineEntry<DisplayRow>;
type RowOf<K extends TranscriptRow['kind']> = TranscriptRow & { kind: K };
/** A row a tool run holds: a call, a web search, or a thought between. */
type RunRow = RowOf<'tool' | 'webSearch' | 'thinking'>;
type RunEntry = { readonly kind: 'row'; readonly row: RunRow };

/** Two or more consecutive finished calls, read as one sentence. */
export interface ToolRunItem {
  readonly kind: 'toolRun';
  /** The disclosure's key: its first row's id, which no later row changes. */
  readonly id: string;
  readonly rows: readonly RunRow[];
  readonly counts: ToolRunCounts;
  readonly failed: number;
}

/** A finished turn's work between its message and its answer. */
export interface WorkItem {
  readonly kind: 'work';
  /** The disclosure's key: the id of the message that opened the turn. */
  readonly id: string;
  /** Group these calls only when the reader opens the work. */
  readonly entries: readonly Entry[];
  readonly hasStages: boolean;
  readonly durationMs: number;
}

/** One file a turn changed. */
interface ChangedFile {
  readonly path: string;
  /** The hunks of each edit the turn made to the file, oldest first, which
   *  a host turns into one diff; absent when an edit recorded none. */
  readonly edits?: readonly NonNullable<ToolFileSection['hunks']>[];
}

/** The files a finished turn changed in two or more changes: its edits' rows
 *  show them one at a time, and its writes and patches stand behind the
 *  turn's work. */
export interface ChangesItem {
  readonly kind: 'changes';
  /** The disclosure's key: the id of the message that opened the turn. */
  readonly id: string;
  readonly files: readonly ChangedFile[];
}

export type LayoutItem = Entry | ToolRunItem | WorkItem | ChangesItem;

/** What a call counts as in a run's sentence. */
function clauseOf(row: RowOf<'tool' | 'webSearch'>): ToolRunClause {
  if (row.kind === 'webSearch') return 'web';
  const child = childRunOf(row.log.toolName);
  if (child) return child;
  return row.model.kind ?? 'other';
}

/** An edit to a file: the change itself is what a person reads, so no group
 *  stands in front of it. */
const isEdit = (row: TranscriptRow): boolean =>
  row.kind === 'tool' && row.model.isEdit;

/** The files `changes` left in place, in first-change order. */
function changedFiles(
  changes: Iterable<ReturnType<typeof fileChanges>[number]>,
): ChangedFile[] {
  const files = new Map<string, ChangedFile['edits']>();
  for (const { path, deleted, hunks } of changes) {
    if (deleted) {
      files.delete(path);
      continue;
    }
    const earlier = files.has(path) ? files.get(path) : [];
    files.set(path, earlier && hunks && [...earlier, hunks]);
  }
  return Array.from(files, ([path, edits]) => ({ path, edits }));
}

/** A call still open keeps its own line, with its timer and live output, an
 *  edit keeps its diff in view, and a message to another agent its words. */
const joinsRun = (entry: Entry): entry is RunEntry =>
  entry.kind === 'row' &&
  !isEdit(entry.row) &&
  (entry.row.kind === 'webSearch' ||
    (entry.row.kind === 'thinking' && !entry.row.streaming) ||
    (entry.row.kind === 'tool' &&
      entry.row.model.status !== 'in_progress' &&
      entry.row.model.sent === undefined &&
      entry.row.model.userInstruction === undefined));

/** Collapse each stretch of two or more calls into one run. */
export function groupToolRuns(
  entries: readonly Entry[],
): (Entry | ToolRunItem)[] {
  const items: (Entry | ToolRunItem)[] = [];
  let stretch: RunEntry[] = [];
  const endStretch = () => {
    const rows = stretch.map(({ row }) => row);
    const calls = rows.filter((row) => row.kind !== 'thinking');
    const [first] = rows;
    if (first && calls.length > 1) {
      // A map keeps its keys in first-use order, the sentence's order.
      const counts = new Map<ToolRunClause, number>();
      for (const call of calls) {
        const clause = clauseOf(call);
        counts.set(clause, (counts.get(clause) ?? 0) + 1);
      }
      items.push({
        kind: 'toolRun',
        id: first.id,
        rows,
        counts: [...counts],
        failed: calls.filter(
          (call) => call.kind === 'tool' && call.model.status === 'failed',
        ).length,
      });
    } else for (const entry of stretch) items.push(entry);
    stretch = [];
  };
  for (const entry of entries) {
    if (joinsRun(entry)) stretch.push(entry);
    else {
      endStretch();
      items.push(entry);
    }
  }
  endStretch();
  return items;
}

const startOf = (entry: Entry): number =>
  entry.kind === 'row' ? entry.row.timestamp : entry.stage.startTime;
const endOf = (entry: Entry): number =>
  entry.kind === 'row'
    ? entry.row.timestamp
    : (entry.stage.end?.at ?? entry.stage.startTime);

/** A user message starts a turn whose work can later collapse. */
export const isTurnStart = (
  entry: LayoutItem,
): entry is { kind: 'row'; row: RowOf<'user'> } =>
  entry.kind === 'row' && entry.row.kind === 'user';
/** What a turn ends on and keeps in view: its answer, or what stopped it. */
const isOutcome = (entry: Entry): boolean =>
  entry.kind === 'row' &&
  ((entry.row.kind === 'assistant' && !entry.row.streaming) ||
    entry.row.kind === 'error');

/** Lit keeps the first id. Only the last text can change on a live update. */
function joinedThought(
  last: StreamingTextRow,
  id: string,
  priorThoughts: string,
  streaming: boolean,
) {
  return {
    ...last,
    id,
    priorThoughts: streaming ? { text: priorThoughts, last } : undefined,
    streaming,
    text: { full: priorThoughts + last.text.full.trim() },
  };
}

/** Joined thoughts keep their first id and follow the final stream. */
export function displayRow(
  row: DisplayRow,
  current: (row: TranscriptRow) => TranscriptRow,
): TranscriptRow {
  const prior = row.priorThoughts;
  if (!prior) return current(row);
  const last = current(prior.last);
  return last !== prior.last && last.kind === 'thinking'
    ? joinedThought(last, row.id, prior.text, last.streaming)
    : row;
}

interface LayoutSource {
  readonly base: TranscriptView;
  readonly running: boolean;
  /** Enough items for the visible list and its next reveal. */
  readonly minimum: number;
}

/** A message and what followed it, up to the next message. */
interface Turn {
  readonly message: (Entry & { readonly row: RowOf<'user'> }) | undefined;
  readonly entries: Entry[];
}

/** Update the list in place. A later message closes the preceding turn
 * for good, provided no earlier row or stage has changed. */
export function updateTurnLayout(
  layout: LayoutItem[],
  previous: LayoutSource,
  { base, running, minimum }: LayoutSource,
): void {
  const before = previous.base;
  const extending = minimum > previous.minimum;
  if (!extending && previous.running === running && base === before) return;

  const prefix = extending ? undefined : transcriptPrefix(before, base);
  const { rows, stages } = base;
  const stage = stages.at(-1);
  // A loose log cannot join a group or change a turn's outcome.
  if (prefix === before.rows.length && previous.running === running) {
    const added = rows.slice(prefix);
    if (
      added.every(
        (row) =>
          row.kind === 'log' &&
          row.stageId === undefined &&
          (!stage || stage.seqNo <= row.seqNo),
      )
    ) {
      for (const row of added) layout.push({ kind: 'row', row });
      return;
    }
  }

  // Every user message contributes at least one item. Walk back to the
  // last reusable turn, or until enough complete turns cover the window.
  // A call belongs with its stage even across intervening messages.
  const last = prefix ? layout.findLastIndex(isTurnStart) : -1;
  const anchor = layout[last];
  const pending = new Set<string>();
  let first = 0;
  let firstStage = stages.length;
  let messages = 0;
  let keep = 0;
  for (let i = rows.length - 1, row = rows[i]; row; row = rows[--i]) {
    if (row.stageId !== undefined) pending.add(row.stageId);
    for (
      let opened = stages[firstStage - 1];
      opened && opened.seqNo >= row.seqNo;
      opened = stages[--firstStage - 1]
    )
      pending.delete(opened.id);
    if (row.kind !== 'user' || row.stageId !== undefined) continue;
    messages++;
    if (pending.size) continue;
    if (prefix && i < prefix && anchor?.kind === 'row' && row === anchor.row)
      keep = last;
    if (keep || messages >= minimum) {
      first = i;
      break;
    }
  }
  layout.length = keep;
  // A repeated call can open a stage without adding a row. Walk the two
  // sequences once, before grouping calls or pulling out completed edits.
  const turnRows = first ? rows.slice(first) : rows;
  const turnStages = first ? stages.slice(firstStage) : stages;
  let grouped: DisplayRow[] | undefined;
  let stageIndex = 0;
  for (let i = 0, first = turnRows[i]; first; first = turnRows[++i]) {
    if (first.kind !== 'thinking' || turnRows[i + 1]?.kind !== 'thinking') {
      grouped?.push(first);
      continue;
    }
    let boundary = turnStages[stageIndex]?.seqNo ?? Infinity;
    while (boundary <= first.seqNo)
      boundary = turnStages[++stageIndex]?.seqNo ?? Infinity;
    const groupStart = i;
    let priorThoughts = '';
    let last = first;
    let streaming = first.streaming;
    for (
      let next = turnRows[i + 1];
      next?.kind === 'thinking' &&
      next.stageId === first.stageId &&
      next.seqNo <= boundary;
      next = turnRows[i + 1]
    ) {
      priorThoughts += last.text.full.trim() + '\n\n';
      streaming ||= next.streaming;
      last = next;
      i++;
    }
    if (priorThoughts) {
      grouped ??= turnRows.slice(0, groupStart);
      grouped.push(joinedThought(last, first.id, priorThoughts, streaming));
    } else grouped?.push(first);
  }
  const timeline = transcriptTimeline({
    rows: grouped ?? turnRows,
    stages: turnStages,
  });

  // What precedes the first message has no turn to stand behind.
  let turn: Turn = { message: undefined, entries: [] };
  const turns = [turn];
  for (const entry of timeline) {
    if (isTurnStart(entry)) {
      turn = { message: entry, entries: [] };
      turns.push(turn);
    } else turn.entries.push(entry);
  }
  const lastTurn = turn;
  for (const { message, entries } of turns) {
    if (message) layout.push(message);
    // Keep the last stretch of answers or errors and anything after it
    // (for example a Stop hook's warning) in view.
    const outcome = message
      ? entries.findLastIndex((entry, i) => {
          const before = entries[i - 1];
          return isOutcome(entry) && !(before && isOutcome(before));
        })
      : -1;
    const worked = outcome < 0 ? entries : entries.slice(0, outcome);
    const kept = outcome < 0 ? [] : entries.slice(outcome);
    // The last turn stays open while running or cut short before an answer.
    const superseded = entries !== lastTurn.entries;
    if (message && (superseded || (!running && outcome >= 0))) {
      const showsEdit = (entry: Entry) =>
        entry.kind === 'row' && isEdit(entry.row);
      const edits = worked.filter(showsEdit);
      const behind = worked.filter((entry) => !showsEdit(entry));
      const [answer] = kept;
      const latest = worked.at(-1);
      if (behind.length > 0 && latest) {
        const finishedAt = answer ? startOf(answer) : endOf(latest);
        layout.push({
          kind: 'work',
          id: message.row.id,
          entries: behind,
          hasStages: behind.some((entry) => entry.kind === 'stage'),
          durationMs: Math.max(0, finishedAt - message.row.timestamp),
        });
      }
      for (const edit of edits) layout.push(edit);
      // One change is already its own row; several are also read by file.
      const changes = worked.flatMap((entry) =>
        entry.kind === 'row' ? fileChanges(entry.row) : [],
      );
      if (changes.length > 1) {
        const files = changedFiles(changes);
        if (files.length > 0)
          layout.push({ kind: 'changes', id: message.row.id, files });
      }
    } else {
      for (const item of groupToolRuns(worked)) layout.push(item);
    }
    for (const entry of kept) layout.push(entry);
  }
}
