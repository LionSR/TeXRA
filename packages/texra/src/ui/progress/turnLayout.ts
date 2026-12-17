/**
 * How the conversation groups a run's transcript for reading: a finished
 * turn's intermediate work stands behind one "Worked for …" line, leaving
 * the message, the edits it made and its answer, and consecutive tool calls
 * read as one sentence. Both are computed from the rows; which groups are open is the
 * surface's.
 */
import { HashMap, Option } from 'effect';

import {
  childRunOf,
  transcriptPrefix,
  transcriptTail,
  normalizeToolName,
  transcriptTimeline,
  type StreamingTextRow,
  type TimelineEntry,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';
import type { TranscriptView } from '@texra-ai/worldline/schemas';
import type { ToolRunClause, ToolRunCounts } from '@ui/copy/toolRun';

type DisplayRow = TranscriptRow & {
  readonly priorThoughts?: { readonly text: string; readonly lastId: string };
};
type Entry = TimelineEntry<DisplayRow>;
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
    priorThoughts: streaming
      ? { text: priorThoughts, lastId: last.id }
      : undefined,
    streaming,
    text: { full: priorThoughts + last.text.full.trim() },
  };
}

/** Resolve live text after grouping. Joined thoughts retain the first
 * id for the display and read the final stream by its own id. */
export function displayRow(
  row: DisplayRow,
  updates: ReturnType<typeof transcriptTail>['updates'],
): TranscriptRow {
  const prior = row.priorThoughts;
  const live = Option.getOrUndefined(
    HashMap.get(updates, prior?.lastId ?? row.id),
  )?.row;
  return live?.kind === 'thinking' && prior
    ? joinedThought(live, row.id, prior.text, live.streaming)
    : (live ?? row);
}

interface LayoutSource {
  readonly transcript: TranscriptView;
  readonly running: boolean;
  /** Enough items for the visible list and its next reveal. */
  readonly minimum: number;
}

/** Update the list in place. A later message closes the preceding turn
 * for good, provided no earlier row or stage has changed. */
export function updateTurnLayout(
  layout: LayoutItem[],
  previous: LayoutSource,
  { transcript, running, minimum }: LayoutSource,
): void {
  const before = transcriptTail(previous.transcript).base;
  transcript = transcriptTail(transcript).base;
  const extending = minimum > previous.minimum;
  if (!extending && previous.running === running && transcript === before)
    return;

  const prefix = extending ? undefined : transcriptPrefix(before, transcript);
  const { rows, stages } = transcript;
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
  const last = prefix ? layout.findLastIndex(isMessage) : -1;
  const anchor = layout[last];
  const pending = new Set<string>();
  let first = 0;
  let firstStage = stages.length;
  let messages = 0;
  let keep = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.stageId !== undefined) pending.add(row.stageId);
    while (firstStage > 0 && stages[firstStage - 1].seqNo >= row.seqNo)
      pending.delete(stages[--firstStage].id);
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
  for (let i = 0; i < turnRows.length; i++) {
    const first = turnRows[i];
    if (first.kind !== 'thinking' || turnRows[i + 1]?.kind !== 'thinking') {
      grouped?.push(first);
      continue;
    }
    while (
      stageIndex < turnStages.length &&
      turnStages[stageIndex].seqNo <= first.seqNo
    )
      stageIndex++;
    const boundary = turnStages[stageIndex]?.seqNo ?? Infinity;
    const groupStart = i;
    let priorThoughts = '';
    let last = first;
    let streaming = first.streaming;
    while (i + 1 < turnRows.length) {
      const next = turnRows[i + 1];
      if (
        next.kind !== 'thinking' ||
        next.stageId !== first.stageId ||
        next.seqNo > boundary
      )
        break;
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
      (index < timeline.length || (!running && outcome !== undefined))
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
