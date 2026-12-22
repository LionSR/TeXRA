/**
 * Each run's trace as rows (the session log's `publish` and `lost`), in the
 * publisher's order. A row the store refused is the run's own to hear at its
 * end (`lost`), never another writer's. The trace's one read side is those
 * rows and the publisher's live text read back (`replayTrace`).
 */
import { Cause, Effect, Ref, Stream, Struct } from 'effect';

import { runEventDraft } from '@shared/session/agentTrace';
import { withLogChannel } from '@logger/effectLog';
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

const CHANNEL = 'runTrace';

/** A session's traces over its publisher. `storage` names the root in what
 *  a run that outlived its session's close is told. */
export const makeRunTrace = Effect.fnUntraced(function* (
  storage: string,
  events: Pick<SessionEventsShape, 'transact' | 'closed'>,
): Effect.fn.Return<Pick<SessionLogShape, 'publish' | 'lost'>> {
  /** Each run's first refused row, until its end takes it. */
  const lost = yield* Ref.make<ReadonlyMap<RunId, Error>>(new Map());
  const warnClosed = yield* Effect.cached(
    Effect.logWarning(
      `Session ${storage} is closed; a run still running published into it and nothing was written`,
    ).pipe(withLogChannel(CHANNEL)),
  );
  return {
    publish: (runId, event) =>
      Effect.suspend(() =>
        events.closed()
          ? warnClosed
          : events.transact((append) => append([runEventDraft(runId, event)])),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.andThen(
            Effect.logError('A row of a run was not written').pipe(
              Effect.annotateLogs({ data: cause }),
              withLogChannel(CHANNEL),
            ),
            Ref.update(lost, (held) =>
              held.has(runId)
                ? held
                : new Map(held).set(runId, ensureError(Cause.squash(cause))),
            ),
          ),
        ),
        Effect.asVoid,
      ),
    lost: (runId) =>
      Ref.modify(lost, (held) => {
        const failure = held.get(runId);
        const kept = new Map(held);
        kept.delete(runId);
        return [
          failure && {
            kind: 'result-lost' as const,
            message: `Rows this run published were not written: ${failure.message}`,
          },
          kept,
        ];
      }),
  };
});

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
