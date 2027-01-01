/**
 * The one transcript reducer: session events straight to a run's
 * `TranscriptView` (rows, stages, compaction blocks) and the run model's
 * inputs. The session view paints the rows of each subscribed run. The
 * conversation index uses the same slot assignments before painting.
 *
 * The caller supplies each event's clock and id, and the reducer owns no
 * clock, timer, IO, or durable write. Each event type writes the value the
 * event means: a stage its entry in `stages`, a tool card its row
 * from one decode (and the stage of a script card the cards under it name),
 * a model's response its text rows, a `log` row its decoded payload
 * (`transcriptLogRows.ts`). The working state lives in `transcriptState.ts`;
 * the live text a stream writes before its response, in
 * `transcriptReads.ts`.
 */
import { Array as Arr, Predicate } from 'effect';
import {
  MESSAGE_TYPES,
  RUN_OUTCOME,
  TOOL_CALL_STATUS,
  isTranscriptEvent,
  responseParts,
  responseStreamId,
  type SessionRow,
  type Stage,
  type ToolCallStatus,
  type TranscriptEvent,
} from '@shared/schemas';
import { compactionActivityRow } from '@shared/transcript/transcriptRow';
import { scriptTitle } from '@shared/tools/toolInputPreview';

import { logRow, STREAMING_TEXT_ROW_KIND } from './transcriptLogRows';
import {
  emptyTranscriptIndexes,
  open,
  hideStream,
  slotRow,
  upsertRow,
  openSlots,
  finishCompactions,
  writableArray,
  rememberSlot,
  type TranscriptUpdate,
  type TranscriptSlot,
  type TranscriptWork,
} from './transcriptState';
import { standingAfter, type LoopStanding } from './runRowReads';
import type { TranscriptView } from './sessionView';

/**
 * A script's stage, projected from cards: a card starting under another card
 * (`stageId`, the `script` card that issued it) opens that card's stage,
 * labelled by its title, or reopens it when the run's end closed it and a
 * resume starts a call again; the script card's own close closes it on its
 * result.
 */
function openCardStage(d: TranscriptUpdate, card: string): void {
  const heading = d.ix.slots.get(card);
  if (heading?.kind !== 'tool') return;
  const at = d.ix.stageIndex.get(card);
  if (at !== undefined && d.next.stages[at]?.end === null) return;
  const stages = writableArray(d, d.next, 'stages');
  if (at === undefined) {
    const input = Predicate.isObject(heading.log.input)
      ? heading.log.input
      : {};
    const name = scriptTitle(input) ?? 'Script';
    const stage: Stage = {
      id: card,
      name,
      seqNo: (d.ix.appended += 1),
      startTime: d.at,
      end: null,
    };
    d.ix.stageIndex.set(card, stages.push(stage) - 1);
  } else {
    // Its time restarts with the resume, so its duration is time it ran.
    stages[at] = {
      ...Arr.getUnsafe(stages, at),
      startTime: d.at,
      end: null,
    };
  }
  d.touched = true;
}

function closeCardStage(
  d: TranscriptUpdate,
  card: string,
  status: ToolCallStatus,
): void {
  const at = d.ix.stageIndex.get(card);
  if (at === undefined) return;
  const stages = writableArray(d, d.next, 'stages');
  stages[at] = {
    ...Arr.getUnsafe(stages, at),
    end: {
      outcome:
        status === TOOL_CALL_STATUS.COMPLETED
          ? RUN_OUTCOME.COMPLETED
          : RUN_OUTCOME.FAILED,
      at: d.at,
    },
  };
  d.touched = true;
}

function write(d: TranscriptUpdate, slot: TranscriptSlot): void {
  rememberSlot(d.ix, slot);
  d.written.push(slot);
}

// A card closes on its own result, or is cut when its run waits or ends. A second
// start restates an open card or reopens a cut one, and is a no-op on one
// its own result closed;
// progress after the close and a close without an open are dropped. Under
// the one publisher those rows cannot arrive out of order, so nothing here
// compensates for a race; the shape is the card's definition.
function record(
  d: TranscriptUpdate,
  event: TranscriptEvent & Pick<SessionRow, 'commit' | 'aggregateId' | 'seq'>,
): void {
  const { ix } = d;
  switch (event.type) {
    case 'log':
    case 'process.output': {
      const row = logRow(
        d,
        event,
        JSON.stringify([event.aggregateId, event.seq]),
      );
      if (row) d.written.push(row);
      return;
    }

    case 'tool.start': {
      if (ix.closed) return;
      // A card starting under a stage opens it, or reopens it after the
      // run's end closed it.
      if (event.stageId !== undefined) openCardStage(d, event.stageId);
      const slot = ix.slots.get(event.logId);
      if (
        slot &&
        (slot.kind !== 'tool' ||
          (slot.log.status !== TOOL_CALL_STATUS.IN_PROGRESS &&
            !slot.call.cutByRunEnd))
      )
        return;
      // A retry keeps its position but states the entire call anew.
      write(d, {
        kind: 'tool',
        base: slot?.base ?? {
          ...open(d, event.logId),
          ...(event.stageId !== undefined && { stageId: event.stageId }),
        },
        log: {
          toolName: event.toolName,
          input: event.input,
          ...(event.card ? { card: event.card } : {}),
          status: TOOL_CALL_STATUS.IN_PROGRESS,
        },
        inputCommit: event.commit,
        call: event.section === undefined ? {} : { section: event.section },
        prepared: undefined,
      });
      return;
    }

    case 'tool.end': {
      if (ix.closed) return;
      const slot = ix.slots.get(event.logId);
      if (slot?.kind !== 'tool') return;
      const inProgress = event.status === TOOL_CALL_STATUS.IN_PROGRESS;
      if (inProgress && slot.log.status !== TOOL_CALL_STATUS.IN_PROGRESS)
        return;
      // A call with a run history ends with its stored result; a card
      // without one with what its tool last stated, which may restate its
      // name, input and card over the ones its `tool.start` opened.
      if (
        event.log &&
        (event.log.toolName !== slot.log.toolName ||
          'input' in event.log ||
          'card' in event.log)
      )
        slot.prepared = undefined;
      slot.log = {
        toolName: slot.log.toolName,
        input: slot.log.input,
        ...(slot.log.card ? { card: slot.log.card } : {}),
        ...event.log,
        ...(event.result === undefined ? {} : { result: event.result }),
        ...(event.edits === undefined ? {} : { edits: event.edits }),
        ...(event.skipped === true ? { skipped: true } : {}),
        status: event.status,
      };
      if (event.log?.input !== undefined) slot.inputCommit = event.commit;
      // The call's own end replaces a cut by the run's end.
      const { cutByRunEnd: _cut, ...call } = slot.call;
      slot.call = call;
      if (!inProgress) closeCardStage(d, event.logId, event.status);
      write(d, slot);
      return;
    }

    // Run facts, not transcript rows: they go to `RunView.context` and
    // `RunView.usage`.
    case 'context.state':
    case 'usage':
      return;

    case 'response':
      // Each part fills the row its stream opened live, now printable on
      // the response's text and at its time, or opens one when nothing
      // streamed; a part the response lacks closes its stream's row on the
      // text it streamed.
      for (const [kind, text] of responseParts(event)) {
        const id = responseStreamId(event.responseId, kind);
        const cut =
          kind === MESSAGE_TYPES.MODEL_RESPONSE ? event.cut : undefined;
        const slot = ix.slots.get(id);
        if (slot?.kind === 'text') {
          slot.base = { ...slot.base, timestamp: d.at };
          if (cut !== undefined) slot.cut = cut;
          closeText(d, slot, text);
        } else if (text !== undefined)
          write(d, {
            kind: 'text',
            base: open(d, id),
            rowKind: STREAMING_TEXT_ROW_KIND[kind],
            text,
            ...(cut === undefined ? {} : { cut }),
          });
      }
      return;
    default:
      event satisfies never;
  }
}

/** Close a text row, now printable, on `text`, or with none on the text it
 *  streamed live, which nothing stores. */
function closeText(
  d: TranscriptUpdate,
  slot: Extract<TranscriptSlot, { kind: 'text' }>,
  text: string | undefined,
): void {
  slot.text = text ?? d.ix.live.get(slot.base.id)?.raw ?? slot.text ?? '';
  write(d, slot);
}

/**
 * A wait, an end or a new owner closes streams on their last text and
 * interrupts open cards and compactions. A resumed model response has
 * new streams but may still supply a tool result for an interrupted call.
 */
function closeWindow(
  d: TranscriptUpdate,
  outcome: LoopStanding['outcome'],
): void {
  const { ix } = d;
  for (const slot of openSlots(ix)) {
    if (slot.kind === 'text') {
      closeText(d, slot, undefined);
      continue;
    }
    slot.log = { ...slot.log, status: TOOL_CALL_STATUS.FAILED };
    slot.call = { ...slot.call, cutByRunEnd: true };
    write(d, slot);
  }
  if (ix.compactions.size) {
    finishCompactions(d, d.next);
    d.touched = true;
  }
  // Output can arrive before its card. A card opened after a wait or
  // a restart cannot claim text from the previous turn.
  ix.live.clear();
  if (outcome === null || !d.next.stages.some(isOpenStage)) return;
  d.next.stages = d.next.stages.map((stage) =>
    isOpenStage(stage) ? { ...stage, end: { outcome, at: d.at } } : stage,
  );
  d.touched = true;
}

const isOpenStage = (stage: Stage): boolean => stage.end === null;

/** The unsent suggestions a conversation keeps: what a menu can list. */
const MAX_SUGGESTED = 20;

/** Update the slots a committed row touches. A session paints them onto
 * its view. The conversation index needs the same boundaries and positions
 * before rendering any tool output. */
export function recordTranscriptEvent(
  transcript: TranscriptView,
  work: TranscriptWork,
  event: SessionRow,
): TranscriptUpdate {
  const d: TranscriptUpdate = {
    ...work,
    next: { ...transcript },
    at: event.at,
    written: [],
    touched: false,
  };
  const standing = standingAfter(event);
  if (standing !== null) {
    d.ix.closed = standing.position !== 'running';
    if (standing.closesWindow) closeWindow(d, standing.outcome);
    if (standing.position === 'waiting') {
      d.ix.lastWait = event.seq;
      // The loop has delivered the previous activation's pending calls.
      // A plugin in this activation can still update its own card next turn.
      if (d.next.finalRows < d.ix.previousRows) {
        d.next.finalRows = d.ix.previousRows;
        d.touched = true;
      }
    }
  } else if (event.type === 'followup.suggested') {
    if (event.messages.length === 0) return d;
    d.next.suggested = [
      ...new Set([...event.messages, ...d.next.suggested]),
    ].slice(0, MAX_SUGGESTED);
    d.touched = true;
  } else if (isTranscriptEvent(event)) {
    record(d, event);
    const { compactions } = d.ix;
    const [first] = d.written;
    if (!first) return d;
    // A later tool result keeps its call's original position. It cannot
    // interrupt a compaction that began after the call.
    const position = first.base.seqNo;
    if (
      event.type === 'tool.start' ||
      event.type === 'tool.end' ||
      (event.type === 'log' &&
        (event.messageType === MESSAGE_TYPES.USER_MESSAGE ||
          event.messageType === MESSAGE_TYPES.ERROR))
    ) {
      for (const [
        id,
        { startPosition, startedAt, interrupted },
      ] of compactions) {
        if (position <= startPosition) break;
        if (interrupted) continue;
        compactions.set(id, { startPosition, startedAt, interrupted: true });
        upsertRow(
          d,
          d.next,
          compactionActivityRow({
            operationId: id,
            status: 'interrupted',
            final: false,
            startPosition,
            startedAt,
          }),
        );
      }
    }
  }
  return d;
}

/**
 * Apply one session event to a run's transcript, advancing the run's working
 * state in `work`. Returns the same value when the event changed nothing the
 * transcript holds.
 */
export function applyTranscriptEvent(
  transcript: TranscriptView,
  work: TranscriptWork,
  event: SessionRow,
): TranscriptView {
  const d = recordTranscriptEvent(transcript, work, event);
  for (const slot of d.written) {
    const row = slotRow(slot, d);
    if (row) upsertRow(d, d.next, row);
    else if (slot.kind === 'text') hideStream(d, d.next, slot.base.id);
  }
  if (event.type === 'run.activate') d.ix.previousRows = d.next.rows.length;
  return d.written.length || d.touched ? d.next : transcript;
}

/** A cold read has neither a live stream nor a local run owner. */
export function coldTranscriptWork(): TranscriptWork {
  return {
    ix: emptyTranscriptIndexes(),
    owned: new WeakSet(),
    interrupted: false,
  };
}
