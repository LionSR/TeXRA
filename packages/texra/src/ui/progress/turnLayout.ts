/**
 * How the conversation groups a run's transcript for reading: a finished
 * turn's intermediate work stands behind one "Worked for …" line, leaving
 * the message, the edits it made and its answer, and consecutive tool calls
 * read as one sentence. Both are computed from the rows; which groups are open is the
 * surface's.
 */
import {
  childRunOf,
  normalizeToolName,
  transcriptTimeline,
  type TimelineEntry,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';
import type { RunView } from '@texra-ai/worldline/schemas';
import type { ToolRunClause, ToolRunCounts } from '@ui/copy/toolRun';

type Entry = TimelineEntry<TranscriptRow>;
type RowOf<K extends TranscriptRow['kind']> = TranscriptRow & { kind: K };
/** A row a tool run holds: a call, a web search, or a thought between. */
type RunRow = RowOf<'tool' | 'webSearch' | 'thinking'>;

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

export type LayoutItem = Entry | ToolRunItem | WorkItem;

/** What a call counts as in a run's sentence. */
function clauseOf(row: RowOf<'tool' | 'webSearch'>): ToolRunClause {
  if (row.kind === 'webSearch') return 'web';
  const child = childRunOf(row.log.toolName);
  if (child) return child;
  const name = normalizeToolName(row.log.toolName);
  if (name === 'grep' || name === 'glob') return 'search';
  return row.model.kind ?? 'other';
}

/** An edit to a file: the change itself is what a person reads, so no group
 *  stands in front of it. */
const isEdit = (row: TranscriptRow): boolean =>
  row.kind === 'tool' && row.model.isEdit;

/** A call still open keeps its own line, with its timer and live output,
 *  and an edit keeps its diff in view. */
const joinsRun = (entry: Entry): entry is { kind: 'row'; row: RunRow } =>
  entry.kind === 'row' &&
  !isEdit(entry.row) &&
  (entry.row.kind === 'webSearch' ||
    (entry.row.kind === 'thinking' && !entry.row.streaming) ||
    (entry.row.kind === 'tool' &&
      entry.row.model.status !== 'in_progress' &&
      entry.row.model.userInstruction === undefined));

/** Collapse each stretch of two or more calls into one run. */
export function groupToolRuns(
  entries: readonly Entry[],
): (Entry | ToolRunItem)[] {
  const items: (Entry | ToolRunItem)[] = [];
  let i = 0;
  while (i < entries.length) {
    const first = entries[i];
    if (!joinsRun(first)) {
      items.push(first);
      i++;
      continue;
    }
    const start = i;
    const rows: RunRow[] = [];
    let calls = 0;
    while (i < entries.length) {
      const entry = entries[i];
      if (!joinsRun(entry)) break;
      rows.push(entry.row);
      if (entry.row.kind !== 'thinking') calls++;
      i++;
    }
    if (calls < 2) {
      for (let j = start; j < i; j++) items.push(entries[j]);
      continue;
    }
    // A map keeps its keys in first-use order, the sentence's order.
    const counts = new Map<ToolRunClause, number>();
    let failed = 0;
    for (const row of rows) {
      if (row.kind === 'thinking') continue;
      const clause = clauseOf(row);
      counts.set(clause, (counts.get(clause) ?? 0) + 1);
      if (row.kind === 'tool' && row.model.status === 'failed') failed++;
    }
    items.push({
      kind: 'toolRun',
      id: first.row.id,
      rows,
      counts: [...counts],
      failed,
    });
  }
  return items;
}

const startOf = (entry: Entry): number =>
  entry.kind === 'row' ? entry.row.timestamp : entry.stage.startTime;
const endOf = (entry: Entry): number =>
  entry.kind === 'row'
    ? entry.row.timestamp
    : (entry.stage.end?.at ?? entry.stage.startTime);

const isMessage = (
  entry: Entry,
): entry is { kind: 'row'; row: RowOf<'user'> } =>
  entry.kind === 'row' && entry.row.kind === 'user';
/** What a turn ends on and keeps in view: its answer, or what stopped it. */
const isOutcome = (entry: Entry): boolean =>
  entry.kind === 'row' &&
  ((entry.row.kind === 'assistant' && !entry.row.streaming) ||
    entry.row.kind === 'error');

/** Join thoughts before grouping calls or pulling edits out of finished work.
 *  Keep the first id for Lit and the last position for live tail updates. */
function displayRowEndingAt(
  { rows, stages }: RunView['transcript'],
  end: number,
): { row: TranscriptRow; start: number } {
  const last = rows[end];
  if (last.kind !== 'thinking' || rows[end - 1]?.kind !== 'thinking')
    return { row: last, start: end };

  const boundary = stages.findLast((stage) => stage.seqNo < last.seqNo);
  const parts = [last.text.full.trim()];
  let start = end;
  let streaming = last.streaming;
  while (start > 0) {
    const previous = rows[start - 1];
    if (
      previous.kind !== 'thinking' ||
      previous.stageId !== last.stageId ||
      (boundary && previous.seqNo < boundary.seqNo)
    )
      break;
    parts.push(previous.text.full.trim());
    streaming ||= previous.streaming;
    start--;
  }
  return {
    start,
    row: {
      ...last,
      id: rows[start].id,
      streaming,
      text: { full: parts.reverse().join('\n\n') },
    },
  };
}

/** An unfinished row stands alone, outside the groups on either side. */
const isOpen = (row: TranscriptRow): boolean =>
  ((row.kind === 'assistant' || row.kind === 'thinking') && row.streaming) ||
  (row.kind === 'tool' && row.model.status === 'in_progress');

/** Update the list's own layout. A fragment of a trailing reply, thought
 *  or tool changes one line. Check the preceding rows by identity since
 *  a batch can also update an earlier card, even one that had finished. */
export function updateTurnLayout(
  layout: LayoutItem[],
  previous: RunView | undefined,
  { transcript, position }: RunView,
): void {
  if (previous?.position === position) {
    const before = previous.transcript;
    if (before === transcript) return;
    const tail = layout.at(-1);
    const { rows, stages } = transcript;
    const row = rows.at(-1);
    if (
      stages === before.stages &&
      rows.length === before.rows.length &&
      tail?.kind === 'row' &&
      tail.row.seqNo === before.rows.at(-1)?.seqNo &&
      row &&
      row.kind === tail.row.kind &&
      row.stageId === tail.row.stageId &&
      row.seqNo === tail.row.seqNo &&
      isOpen(tail.row) &&
      isOpen(row)
    ) {
      let i = 0;
      while (i < rows.length - 1 && rows[i] === before.rows[i]) i++;
      if (i === rows.length - 1) {
        layout[layout.length - 1] = {
          kind: 'row',
          row: displayRowEndingAt(transcript, i).row,
        };
        return;
      }
    }
  }
  const rows: TranscriptRow[] = [];
  for (let end = transcript.rows.length - 1; end >= 0;) {
    const { row, start } = displayRowEndingAt(transcript, end);
    rows.push(row);
    end = start - 1;
  }
  const timeline = transcriptTimeline({
    rows: rows.reverse(),
    stages: transcript.stages,
  });
  layout.length = 0;
  let index = 0;
  while (index < timeline.length) {
    // What precedes the first message has no turn to stand behind.
    const first = timeline[index];
    const message = isMessage(first) ? first : undefined;
    if (message) {
      layout.push(message);
      index++;
    }
    const start = index;
    // Keep the last stretch of answers or errors and anything after it
    // (for example a Stop hook's warning) in view.
    let outcome: number | undefined;
    while (index < timeline.length && !isMessage(timeline[index])) {
      if (
        message &&
        isOutcome(timeline[index]) &&
        (index === start || !isOutcome(timeline[index - 1]))
      )
        outcome = index;
      index++;
    }
    const end = outcome ?? index;
    // The last turn stays open while running or cut short before an answer.
    if (
      message &&
      (index < timeline.length ||
        (position !== 'running' && outcome !== undefined))
    ) {
      const edits: Entry[] = [];
      const behind: Entry[] = [];
      let hasStages = false;
      for (let i = start; i < end; i++) {
        const entry = timeline[i];
        if (entry.kind === 'row' && isEdit(entry.row)) edits.push(entry);
        else {
          hasStages ||= entry.kind === 'stage';
          behind.push(entry);
        }
      }
      if (behind.length > 0) {
        const finishedAt =
          outcome === undefined
            ? endOf(timeline[end - 1])
            : startOf(timeline[outcome]);
        layout.push({
          kind: 'work',
          id: message.row.id,
          entries: behind,
          hasStages,
          durationMs: Math.max(0, finishedAt - message.row.timestamp),
        });
      }
      for (const edit of edits) layout.push(edit);
    } else {
      for (const item of groupToolRuns(timeline.slice(start, end)))
        layout.push(item);
    }
    for (let i = end; i < index; i++) layout.push(timeline[i]);
  }
}
