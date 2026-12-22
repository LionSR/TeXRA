/**
 * The `log` transcript rows: a `log` row carries a payload keyed by a
 * message type, decoded here exactly once (`decodeLogPayload`). A payload
 * its schema rejects is written as an error row naming the diagnostic, never
 * dropped or cast.
 */

import {
  MESSAGE_TYPES,
  decodeLogPayload,
  type StreamKind,
  type TraceRowFields,
} from '@shared/schemas';
import { elidedNote } from '@utils/text/appendTail';
import {
  compactionActivityRow,
  type StreamingTextRow,
} from '@shared/transcript/transcriptRow';

import {
  open,
  upsertRow,
  type RowState,
  type TranscriptUpdate,
} from './transcriptState';

/** The row each kind of streaming markdown text paints: a model's stream
 *  and its response's part, or a `log` row of the same message type. */
export const STREAMING_TEXT_ROW_KIND: Readonly<
  Record<StreamKind, StreamingTextRow['kind']>
> = Object.freeze({
  [MESSAGE_TYPES.MODEL_RESPONSE]: 'assistant',
  [MESSAGE_TYPES.THINKING]: 'thinking',
});

/**
 * Each log gets a position. A compaction updates its one row at the
 * first position instead of emitting a separate log for each phase.
 */
export function logRow(
  d: TranscriptUpdate,
  event: Extract<TraceRowFields, { type: 'log' | 'process.output' }>,
  id: string,
): Exclude<RowState, { kind: 'tool' }> | undefined {
  if (event.type === 'process.output') {
    const level = event.stream === 'stderr' ? 'warn' : 'info';
    return {
      kind: 'log',
      base: open(d, id, level),
      text:
        event.elided === undefined
          ? event.text
          : `${elidedNote(event.elided)}\n${event.text}`,
      payload: { messageType: MESSAGE_TYPES.DEFAULT, data: undefined },
    };
  }
  const messageType = event.messageType ?? MESSAGE_TYPES.DEFAULT;
  const text = event.message;
  const decoded = decodeLogPayload(messageType, event.data);
  if ('issue' in decoded) {
    return {
      kind: 'log',
      base: open(d, id, 'error'),
      text: `Malformed ${messageType} payload`,
      payload: {
        messageType: MESSAGE_TYPES.ERROR,
        data: { message: decoded.issue },
      },
    };
  }
  const base = open(d, id, event.level);
  const { payload } = decoded;
  switch (payload.messageType) {
    case MESSAGE_TYPES.MODEL_RESPONSE:
    case MESSAGE_TYPES.THINKING:
      return {
        kind: 'text',
        base,
        rowKind: STREAMING_TEXT_ROW_KIND[payload.messageType],
        text,
      };
    case MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY: {
      const { ix } = d;
      const { data } = payload;
      const { operationId } = data;
      d.touched = true;
      const pending = ix.compactions;
      if (data.state === 'started') {
        const start = { startPosition: base.seqNo, startedAt: d.at };
        const row = compactionActivityRow({
          operationId,
          status: 'running',
          ...start,
        });
        // The transcript already remembers every completed operation.
        if (ix.rowIndex.has(row.id)) return;
        ix.compactions ??= {
          running: new Map(),
          interrupted: new Map(),
        };
        ix.compactions.running.set(operationId, start);
        upsertRow(d, d.next, row);
        return;
      }
      // An outcome can complete a provisional interruption until a
      // wait, end or change of owner closes the window.
      if (!pending) return;
      const start =
        pending.running.get(operationId) ??
        pending.interrupted.get(operationId);
      if (!start) return;
      pending.running.delete(operationId);
      pending.interrupted.delete(operationId);
      if (!pending.running.size && !pending.interrupted.size)
        ix.compactions = undefined;
      const block = { operationId, ...start };
      const row = compactionActivityRow(
        data.state === 'completed'
          ? {
              ...block,
              status: data.state,
              freed: data.freed,
              ...(data.replaced !== undefined && { replaced: data.replaced }),
            }
          : { ...block, status: data.state },
      );
      upsertRow(d, d.next, row);
      return;
    }
    case MESSAGE_TYPES.USER_MESSAGE: {
      // The first message a wait was followed by is where "Fork from here"
      // cuts; the rest of a batch taken at that wait share its cut, so only
      // the first offers it, and the first message of all cuts before
      // nothing.
      const forkAt = d.ix.last.user === undefined ? null : d.ix.lastWait;
      d.ix.lastWait = null;
      d.next.suggested = d.next.suggested.filter((message) => message !== text);
      return {
        kind: 'log',
        base,
        text,
        payload,
        ...(forkAt === null ? {} : { forkAt }),
      };
    }
    default:
      return { kind: 'log', base, text, payload };
  }
}
