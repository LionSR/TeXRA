/**
 * Each run's trace sink (the session log's `publish` and `lost`): its rows
 * in the publisher's order, and what it streams as the publisher's live
 * text. A row the store refused is the run's own to hear at its end
 * (`lost`), never another writer's. The trace's one read side is those rows
 * and that text read back (`replayTrace`).
 */
import { Effect, Stream, Struct } from 'effect';

import { runEventDraft } from '@agent/trace/TraceEmitter';
import { writeLogLine } from '@logger/logSink';
import type { AgentEvent } from '@shared/session/agentEvent';
import {
  TOOL_CALL_STATUS,
  responseParts,
  responseStreamId,
  type CommitOrdinal,
  type RunId,
  type DisplayRow,
  type TextChunk,
  TRACE_ROW_TYPES,
} from '@shared/schemas';
import { boundsLifecycle } from '@shared/session/runFacts';
import type { SessionEventsShape } from '@shared/session/sessionEvents';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { ensureError } from '@utils/errors/errorMessage';

/** Build a session's trace sink over its publisher: past the publisher's
 *  close, an event writes nothing. `storage` names the root in what the
 *  sink logs. */
export function makeRunTrace(
  storage: string,
  events: Pick<SessionEventsShape, 'detach' | 'streamText' | 'closed'>,
): Pick<SessionLogShape, 'publish' | 'lost'> {
  /** Each run's first refused row, until its end takes it. */
  const lost = new Map<RunId, Error>();
  const keep = (runId: RunId, failure: unknown) => {
    if (!lost.has(runId)) lost.set(runId, ensureError(failure));
  };
  let reportedLateWrite = false;
  /** A row after the doors shut writes nothing, and the first says so: what
   *  still publishes then is a run that outlived its session's close. */
  const refusedAfterClose = (): boolean => {
    if (!events.closed()) return false;
    if (!reportedLateWrite) {
      reportedLateWrite = true;
      writeLogLine(
        'runTrace',
        `Session ${storage} is closed; a run still running published into it and nothing was written`,
      );
    }
    return true;
  };
  return {
    publish: (runId, event) => {
      if (refusedAfterClose()) return;
      switch (event.type) {
        case 'stream.start':
        case 'stream.chunk':
        case 'stream.end':
          events.streamText(runId, event);
          return;
      }
      // The first lost row's error is kept.
      events.detach(
        (append) => {
          const draft = runEventDraft(runId, event);
          return draft === null ? Effect.void : append([draft]);
        },
        // A refused row, or its transaction failing (a busy lock past the
        // budget, the store gate, the commit), loses the row; the first loss
        // is kept for the run's end.
        (error) => keep(runId, error),
      );
    },
    lost: (runId) =>
      Effect.sync(() => {
        const failure = lost.get(runId);
        lost.delete(runId);
        return failure === undefined
          ? undefined
          : {
              kind: 'result-lost' as const,
              message: `Rows this run published were not written: ${failure.message}`,
            };
      }),
  };
}

/** The rows a trace event is stored as: every one but a stream's. */
const STORED_TRACE: ReadonlySet<string> = new Set(TRACE_ROW_TYPES);
/** The columns the store adds to a trace event's row. */
const ENVELOPE = ['aggregateId', 'seq', 'commit', 'at'] as const;

/**
 * Turn one activation's rows and intervening live text into its trace.
 * A completed response supplies any text the reader did not see live.
 * A removal belongs to its whole family, but its sequence belongs only
 * to its root. Commits order all rows, including a child's earlier events.
 * Every display row of one commit arrives in the same batch.
 */
export function replayTrace<E>(
  inputs: Stream.Stream<
    {
      readonly rows: readonly DisplayRow[];
      readonly chunks: readonly TextChunk[];
    },
    E
  >,
  activation: CommitOrdinal,
): Stream.Stream<AgentEvent, E> {
  interface Reading {
    commit: CommitOrdinal;
    readonly text: Map<string, string | null>;
    ended: boolean;
  }
  /** A live text input as the events of its stream: its start when a
   *  model's stream first shows, the chunk it extends it with, and its end
   *  when it ended. */
  const chunkOf = ({ text }: Reading, input: TextChunk): AgentEvent[] => {
    const { rowId: id, kind, ended } = input;
    const held = text.get(id);
    if (held === null) return [];
    const at = held?.length ?? 0;
    const events: AgentEvent[] =
      held === undefined && kind !== undefined
        ? [{ type: 'stream.start', id, kind }]
        : [];
    if (input.to > at && input.from <= at) {
      const chunk = input.text.slice(at - input.from);
      text.set(id, (held ?? '') + chunk);
      events.push({ type: 'stream.chunk', id, text: chunk });
    }
    if (ended === true) {
      text.set(id, null);
      events.push({ type: 'stream.end', id });
    }
    return events;
  };
  /** A response's parts as the streams they fill: each one's start if no
   *  chunk of it came, the text no chunk carried, and its end. */
  const responseOf = (
    { text }: Reading,
    row: Extract<DisplayRow, { type: 'response' }>,
  ): AgentEvent[] =>
    responseParts(row).flatMap(([kind, final]): AgentEvent[] => {
      const id = responseStreamId(row.responseId, kind);
      const held = text.get(id);
      if (held === null || (held === undefined && !final)) return [];
      text.set(id, null);
      const streamed = held ?? '';
      const missing = final?.startsWith(streamed)
        ? final.slice(streamed.length)
        : '';
      return [
        ...(held === undefined
          ? [{ type: 'stream.start' as const, id, kind }]
          : []),
        ...(missing
          ? [{ type: 'stream.chunk' as const, id, text: missing }]
          : []),
        { type: 'stream.end', id },
      ];
    });
  /** A row of the run as the trace events it stands for. */
  const eventsOf = (reading: Reading, row: DisplayRow): AgentEvent[] => {
    const { text } = reading;
    reading.commit = row.commit;
    // Its end, the next activation, or the run's removal ends the read.
    reading.ended ||= row.type === 'run.removed' || boundsLifecycle(row);
    if (row.type === 'response') return responseOf(reading, row);
    if (!STORED_TRACE.has(row.type)) return [];
    // A closed card's output text is done with, as the session drops it.
    if (row.type === 'tool.end' && row.status !== TOOL_CALL_STATUS.IN_PROGRESS)
      text.set(row.logId, null);
    // cast: a stored trace row is its trace event plus the envelope the store and `runEventDraft` add.
    return [Struct.omit(row, ENVELOPE) as AgentEvent];
  };
  return inputs.pipe(
    Stream.mapAccum(
      (): Reading => ({ commit: activation, text: new Map(), ended: false }),
      (reading, { rows, chunks }) => {
        const through = reading.commit;
        const events: AgentEvent[] = [];
        for (const row of rows) {
          if (reading.ended) break;
          if (row.commit > through) events.push(...eventsOf(reading, row));
        }
        if (!reading.ended)
          for (const chunk of chunks) events.push(...chunkOf(reading, chunk));
        return [reading, [{ events, last: reading.ended }]] as const;
      },
    ),
    Stream.takeUntil((read) => read.last),
    Stream.flatMap((read) => Stream.fromIterable(read.events)),
  );
}
