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
import type { StreamingTextRow } from '@shared/transcript/transcriptRow';

import { open, type RowState, type TranscriptUpdate } from './transcriptState';

/** The row each kind of streaming markdown text paints: a model's stream
 *  and its response's part, or a `log` row of the same message type. */
export const STREAMING_TEXT_ROW_KIND: Readonly<
  Record<StreamKind, StreamingTextRow['kind']>
> = Object.freeze({
  [MESSAGE_TYPES.MODEL_RESPONSE]: 'assistant',
  [MESSAGE_TYPES.THINKING]: 'thinking',
});

/**
 * A log or process row has its own sequence number. It is complete on
 * arrival and needs no slot for subsequent updates.
 */
export function logRow(
  d: TranscriptUpdate,
  event: Extract<TraceRowFields, { type: 'log' | 'process.output' }>,
  id: string,
): Exclude<RowState, { kind: 'tool' }> {
  if (event.type === 'process.output') {
    const level = event.stream === 'stderr' ? 'warn' : 'info';
    return {
      kind: 'log',
      base: open(d, id, true, level),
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
      base: open(d, id, true, 'error'),
      text: `Malformed ${messageType} payload`,
      payload: {
        messageType: MESSAGE_TYPES.ERROR,
        data: { message: decoded.issue },
      },
    };
  }
  const base = open(d, id, true, event.level);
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
    case MESSAGE_TYPES.USER_MESSAGE: {
      // The first message a wait was followed by is where "Fork from here"
      // cuts; the rest of a batch taken at that wait share its cut, so only
      // the first offers it, and the first message of all cuts before
      // nothing.
      const forkAt = d.ix.last.user === undefined ? null : d.ix.lastWait;
      d.ix.lastWait = null;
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
