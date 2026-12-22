/**
 * The text a session's runs are streaming: what a model has written of a
 * response not yet committed and what a running tool has printed on its
 * card. Never stored. It is one immutable value, held by the session's
 * publisher (`SessionEvents`), which is its only writer: a stream's text
 * extends it ({@link withText}) and the rows a job commits drop what
 * they are done with ({@link withoutClosedText}), both in the publisher's
 * own turn, so the value is always the text of the rows still open. A reader
 * keeps the value it last read and asks for what was added since
 * ({@link textChunksSince}): a reader that starts late reads every open row
 * whole, and one that falls behind reads one larger chunk.
 *
 * Pure: no IO and no clock.
 */
import {
  TOOL_CALL_STATUS,
  responseParts,
  responseStreamId,
  type DisplayRow,
  type RunId,
  type StreamKind,
  type TextChunk,
} from '@shared/schemas';

import { standingAfter } from './runRowReads';

/** One append to a row's text and the appends before it. Successive values
 *  share the chain, so a reader's earlier value stays a position in it. */
interface TextNode {
  readonly previous: TextNode | undefined;
  readonly text: string;
  /** The row's whole length through this append. */
  readonly length: number;
  /** A model's stream: what its row shows; a card's output has none. */
  readonly kind: StreamKind | undefined;
  /** The stream ended with nothing to fill its row. */
  readonly ended?: true;
}

/** Each run's open rows, by row id, each at its newest append. */
export type LiveText = ReadonlyMap<RunId, ReadonlyMap<string, TextNode>>;

/** Each publisher and reader starts with its own empty set of streams. */
export const emptyLiveText = (): LiveText => new Map();

/** Text a running row gained: a model's stream names its `kind`, and a tool
 *  card's output has none. */
export interface StreamedText {
  readonly id: string;
  readonly text: string;
  readonly kind?: StreamKind;
}

/** `held` with `text` appended to the row `id` of `runId`, which its first
 *  text opens. `held` itself when `text` is empty. */
export function withText(
  held: LiveText,
  runId: RunId,
  { id, text, kind }: StreamedText,
): LiveText {
  if (text === '') return held;
  const rows = held.get(runId);
  const previous = rows?.get(id);
  const length = (previous?.length ?? 0) + text.length;
  return new Map(held).set(
    runId,
    new Map(rows).set(id, { previous, text, length, kind }),
  );
}

/** `held` with the stream on row `id` ended, which its readers close the row
 *  on. `held` itself when the stream had no text. */
export function withStreamEnded(
  held: LiveText,
  runId: RunId,
  id: string,
): LiveText {
  const rows = held.get(runId);
  const previous = rows?.get(id);
  if (previous === undefined) return held;
  return new Map(held).set(
    runId,
    new Map(rows).set(id, { ...previous, previous, text: '', ended: true }),
  );
}

/** `held` without the text the committed `rows` are done with: the streams a
 *  response fills, a card's output at its terminal result, and every row of
 *  a run when it rests, ends, starts again or is removed. `held`
 *  itself when they close nothing. */
export function withoutClosedText(
  held: LiveText,
  rows: readonly DisplayRow[],
): LiveText {
  if (!held.size) return held;
  let next: Map<RunId, ReadonlyMap<string, TextNode>> | undefined;
  const drop = (id: RunId) => {
    if ((next ?? held).has(id)) (next ??= new Map(held)).delete(id);
  };
  for (const row of rows) {
    if (row.type === 'run.removed') {
      for (const id of row.runIds) drop(id);
      continue;
    }
    const open = (next ?? held).get(row.aggregateId);
    if (open === undefined) continue;
    if (standingAfter(row)?.closesWindow) {
      drop(row.aggregateId);
      continue;
    }
    let closed: readonly string[];
    if (row.type === 'response')
      closed = responseParts(row).map(([kind]) =>
        responseStreamId(row.responseId, kind),
      );
    else if (
      row.type === 'tool.end' &&
      row.status !== TOOL_CALL_STATUS.IN_PROGRESS
    )
      closed = [row.logId];
    else continue;
    const remaining = new Map(open);
    for (const id of closed) remaining.delete(id);
    if (remaining.size === open.size) continue;
    if (remaining.size === 0) drop(row.aggregateId);
    else (next ??= new Map(held)).set(row.aggregateId, remaining);
  }
  return next ?? held;
}

/** The text each row of the `subscribed` runs gained from `held`, the value
 *  this reader read last, to `next`: the appends since, or the whole row
 *  when its text began anew (or the reader holds none of it); with a
 *  stream's kind, and its end once it ended. */
export function textChunksSince(
  held: LiveText,
  next: LiveText,
  subscribed: ReadonlySet<RunId>,
): TextChunk[] {
  const chunks: TextChunk[] = [];
  if (next === held) return chunks;
  const fewer = subscribed.size < next.size;
  for (const runId of fewer ? subscribed : next.keys()) {
    if (!fewer && !subscribed.has(runId)) continue;
    const rows = next.get(runId);
    if (!rows) continue;
    const heldRows = held.get(runId);
    for (const [rowId, newest] of rows) {
      const read = heldRows?.get(rowId);
      if (newest === read) continue;
      // Back to the node this reader read, or to the start of a chain it
      // read none of.
      const parts: string[] = [];
      let at: TextNode | undefined = newest;
      while (at !== undefined && at !== read) {
        parts.push(at.text);
        at = at.previous;
      }
      const from = at === undefined ? 0 : at.length;
      const { length: to, kind, ended } = newest;
      if (to === 0 || (to <= from && ended === undefined)) continue;
      chunks.push({
        _tag: 'chunk',
        runId,
        rowId,
        from,
        to,
        text: parts.toReversed().join(''),
        ...(kind === undefined ? {} : { kind }),
        ...(ended === undefined ? {} : { ended }),
      });
    }
  }
  return chunks;
}
