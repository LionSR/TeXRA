/**
 * The one transcript reducer: session events straight to a run's
 * `TranscriptView` (rows, stages, compaction blocks) and the run model's
 * inputs. The session view's updater runs it for every subscribed run, and
 * `buildRunTranscript` runs the same reducer over one aggregate's committed
 * rows where no view holds the run, so live and cold reads cannot drift.
 *
 * The caller supplies each event's clock and id, and the reducer owns no
 * clock, timer, IO, or durable write. Each event type writes the value the
 * event means: a plugin's stage its entry in `stages`, a tool card its row
 * from one decode (and the stage of a script card the cards under it name),
 * a model's response its text rows, a `log` row its decoded payload
 * (`transcriptLogRows.ts`). The working state lives in `transcriptState.ts`;
 * the live text a stream writes before its response, in
 * `transcriptReads.ts`.
 */
import { Predicate } from 'effect';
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
  type ToolUseLog,
  type TranscriptEvent,
} from '@shared/schemas';
import {
  applyCompactionActivityEvent,
  finalizeCompactionActivities,
} from '@shared/runs/compactionActivityProjection';
import { scriptTitle } from '@shared/tools/toolInputPreview';

import {
  recordLogRow,
  recordProcessOutputRow,
  STREAMING_TEXT_ROW_KIND,
} from './transcriptLogRows';
import {
  emptyTranscript,
  emptyTranscriptIndexes,
  open,
  paint,
  markFinal,
  takesLiveText,
  upsertCompactionRows,
  writableArray,
  write,
  type TranscriptUpdate,
  type RowState,
  type TranscriptWork,
} from './transcriptState';
import { standingAfter, type RunStanding } from './runRowReads';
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
  if (at !== undefined && d.next.stages[at].end === null) return;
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
    stages[at] = { ...stages[at], startTime: d.at, end: null };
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
    ...stages[at],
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

// A card closes on its own result, or is cut when its run waits or ends. A second
// start restates an open card or reopens a cut one, and is a no-op on one
// its own result closed;
// progress after the close and a close without an open are dropped. Under
// the one publisher those rows cannot arrive out of order, so nothing here
// compensates for a race; the shape is the card's definition.
function record(
  d: TranscriptUpdate,
  event: TranscriptEvent & Pick<SessionRow, 'commit'>,
): void {
  const { ix } = d;
  switch (event.type) {
    case 'log':
      recordLogRow(d, event);
      return;
    case 'process.output':
      recordProcessOutputRow(d, event);
      return;

    case 'tool.start': {
      if (ix.closed) return;
      // event.logId is the canonical id: SDK consumers correlate
      // tool.start/end by it, and the row shares it.
      const log = {
        toolName: event.toolName,
        input: event.input,
        ...(event.card ? { card: event.card } : {}),
        status: TOOL_CALL_STATUS.IN_PROGRESS,
      } satisfies ToolUseLog;
      const call =
        event.section !== undefined ? { section: event.section } : {};
      // A card starting under a stage opens it, or reopens it after the
      // run's end closed it.
      if (event.stageId !== undefined) openCardStage(d, event.stageId);
      const slot = ix.slots.get(event.logId);
      if (slot) {
        if (
          slot.kind === 'tool' &&
          (slot.log.status === TOOL_CALL_STATUS.IN_PROGRESS ||
            slot.call.cutByRunEnd === true)
        ) {
          slot.log = log;
          slot.inputCommit = event.commit;
          slot.call = call;
          write(d, slot);
        }
        return;
      }
      write(d, {
        kind: 'tool',
        base: {
          ...open(d, event.logId, false),
          ...(event.stageId !== undefined && { stageId: event.stageId }),
        },
        log,
        inputCommit: event.commit,
        call,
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
      slot.log = {
        toolName: slot.log.toolName,
        input: slot.log.input,
        ...(slot.log.card ? { card: slot.log.card } : {}),
        ...event.log,
        ...(event.result === undefined ? {} : { result: event.result }),
        ...(event.skipped === true ? { skipped: true } : {}),
        status: event.status,
      };
      if (event.log?.input !== undefined) slot.inputCommit = event.commit;
      // The call's own end replaces a cut by the run's end.
      const { cutByRunEnd: _cut, ...call } = slot.call;
      slot.call = call;
      if (!inProgress) {
        slot.base = markFinal(ix, slot.base);
        closeCardStage(d, event.logId, event.status);
      }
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
            base: open(d, id, true),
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
  slot: Extract<RowState, { kind: 'text' }>,
  text: string | undefined,
): void {
  slot.base = markFinal(d.ix, slot.base);
  slot.text = text ?? d.ix.live.get(slot.base.id)?.raw ?? slot.text;
  write(d, slot);
}

/** Where a lifecycle row leaves its run ({@link standingAfter}) moves the
 *  transcript boundary: a waiting or ended run closes every open stream on
 *  the text it streamed (no response filled it), fails every open card as cut by the run's end (`ToolRow.cutByRunEnd`)
 *  and finishes every open compaction as interrupted; an ended one also
 *  closes every open stage on its outcome, as the drain that ends a
 *  run no driver holds does. */
function applyStandingToTranscript(
  d: TranscriptUpdate,
  standing: RunStanding,
): void {
  const { ix } = d;
  if (standing.position === 'running') {
    ix.closed = false;
    return;
  }
  ix.closed = true;
  // Normally every row has already finished. On interruption, close the
  // rest in first-appearance order, even when a retry reopened an old id.
  for (const slot of ix.slots.values()) {
    if (!takesLiveText(slot)) continue;
    if (slot.kind === 'text') {
      closeText(d, slot, undefined);
      continue;
    }
    slot.base = markFinal(ix, slot.base);
    slot.log = { ...slot.log, status: TOOL_CALL_STATUS.FAILED };
    slot.call = { ...slot.call, cutByRunEnd: true };
    write(d, slot);
  }
  const compactions = finalizeCompactionActivities(ix.compactionState);
  if (compactions.length > 0) {
    upsertCompactionRows(d, d.next, compactions);
    d.touched = true;
  }
  const { outcome } = standing;
  if (outcome === null || !d.next.stages.some(isOpenStage)) return;
  d.next.stages = d.next.stages.map((stage) =>
    isOpenStage(stage) ? { ...stage, end: { outcome, at: d.at } } : stage,
  );
  d.touched = true;
}

const isOpenStage = (stage: Stage): boolean => stage.end === null;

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
    stampId: JSON.stringify([event.aggregateId, event.seq]),
    written: [],
    touched: false,
  };
  if (event.type === 'run.position' && event.payload.at === 'waiting')
    d.ix.lastWait = event.seq;
  const standing = standingAfter(event);
  if (standing !== null) applyStandingToTranscript(d, standing);
  else if (isTranscriptEvent(event)) {
    record(d, event);
    // A transcript event's position is the first slot it writes (a
    // response writes two): the row's first appearance (a tool's first-seen
    // one), so a tool that started before a compaction and ended after it
    // never interrupts it.
    const position = d.written[0]?.base.seqNo;
    if (position !== undefined) {
      const changed = applyCompactionActivityEvent(
        d.ix.compactionState,
        event,
        position,
        event.at,
      );
      if (changed.length > 0) {
        upsertCompactionRows(d, d.next, changed);
        d.touched = true;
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
  for (const slot of d.written) paint(d, slot);
  return d.touched ? d.next : transcript;
}

/** A cold read has neither a live stream nor a local run owner. */
export function coldTranscriptWork(): TranscriptWork {
  return {
    ix: emptyTranscriptIndexes(),
    owned: new WeakSet(),
    interrupted: false,
  };
}

/**
 * One aggregate's transcript, built cold from its committed rows by the same
 * reducer the session view runs. Empty when the run has no rows. Only the
 * session view advances `finalRows`, so a cold read uses `rows`.
 */
export function buildRunTranscript(
  events: readonly SessionRow[],
): TranscriptView {
  const work = coldTranscriptWork();
  let transcript = emptyTranscript();
  const start = events[0];
  if (start === undefined) return transcript;
  if (start.type !== 'run.start' || start.seq !== 1) {
    throw new Error('A transcript read must begin with its creation row.');
  }
  for (const event of events) {
    transcript = applyTranscriptEvent(transcript, work, event);
  }
  return transcript;
}
