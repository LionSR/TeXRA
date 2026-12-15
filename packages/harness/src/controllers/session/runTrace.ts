/**
 * Each run's trace sink (the session log's `publish` and `lost`): its rows
 * in the publisher's order, and what it streams as the publisher's live
 * text. A row the store refused is the run's own to hear at its end
 * (`lost`), never another writer's. The trace's one read side is those rows
 * and that text read back (`replayTrace`).
 */
import { type Context, Effect, Stream, Struct } from 'effect';

import { runEventDraft } from '@agent/trace/TraceEmitter';
import { writeLogLine } from '@logger/logSink';
import type { AgentEvent } from '@shared/session/agentEvent';
import {
  TOOL_CALL_STATUS,
  responseParts,
  responseStreamId,
  type RunId,
  type CommitOrdinal,
  type DisplayRow,
  type SessionViewInput,
  type TextChunk,
  TRACE_ROW_TYPES,
} from '@shared/schemas';
import { boundsLifecycle } from '@shared/session/runFacts';
import type { SessionInputs } from '@shared/session/sessionInputs';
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
 * A run's trace read back from its session's view inputs, for every reader
 * of `Run.events`: the rows of the reader's activation, then each as it
 * commits with the text streamed between them, until its `run.end` (or,
 * with none stored, every row committed when the run was over);
 * then `result`'s failure. A model's streams are read off the live text and
 * the response that fills them: one that ended before the reader came
 * arrives as one chunk of its response's text, so a reader's chunks always
 * add up to each response's text.
 */
export function replayTrace<E>(
  session: {
    /** The reader of this run's own history. */
    readonly inputs: Context.Service.Shape<typeof SessionInputs>['read'];
    /** `finished`: the view applied every write committed so far; `now()`:
     *  the head. */
    readonly log: {
      readonly drained: Effect.Effect<void>;
      readonly now: () => CommitOrdinal;
    };
  },
  runId: RunId,
  /** A commit in the reader's activation: it reads the latest at or before. */
  activation: CommitOrdinal,
  result: Effect.Effect<unknown, E>,
): Stream.Stream<AgentEvent, E> {
  const id = runId;
  /** A row of this run; the listing is a summary of every run, not history. */
  const own = (
    input: SessionViewInput,
  ): input is Extract<SessionViewInput, { _tag: 'event' }> =>
    input._tag === 'event' &&
    input.read !== 'listing' &&
    input.event.aggregateId === id;
  interface Reading {
    /** Inputs up through `replay.complete`, possibly split over frames. */
    history: SessionViewInput[] | null;
    /** The last read sequence and its kinds. A priced row and its usage
     *  projection can share a sequence. */
    seq: number;
    readonly kinds: Set<DisplayRow['type']>;
    /** Open streams' and cards' text. Null marks one that ended. */
    readonly text: Map<string, string | null>;
    drainedTo: CommitOrdinal;
    /** The store's head once the run was over, its end stored or not. */
    endAt: CommitOrdinal | null;
    ended: boolean;
  }
  const done = ({ ended, endAt, drainedTo }: Reading) =>
    ended || (endAt !== null && drainedTo >= endAt);
  /** A live text input as the events of its stream: its start when a
   *  model's stream first shows, the chunk it extends it with, and its end
   *  when it ended. */
  const chunkOf = ({ text }: Reading, input: TextChunk): AgentEvent[] => {
    const { rowId: id, kind, ended } = input;
    const held = text.get(id);
    if (input.runId !== runId || held === null) return [];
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
    const { seq, kinds, text } = reading;
    if (row.seq < seq || (row.seq === seq && kinds.has(row.type))) return [];
    if (row.seq > seq) kinds.clear();
    reading.seq = row.seq;
    kinds.add(row.type);
    // Its end, the next activation, or the run's removal ends the read.
    reading.ended ||= row.type === 'run.removed' || boundsLifecycle(row, runId);
    if (row.type === 'response') return responseOf(reading, row);
    if (!STORED_TRACE.has(row.type)) return [];
    // A closed card's output text is done with, as the session drops it.
    if (row.type === 'tool.end' && row.status !== TOOL_CALL_STATUS.IN_PROGRESS)
      text.set(row.logId, null);
    // cast: a stored trace row is its trace event plus the envelope the store and `runEventDraft` add.
    return [Struct.omit(row, ENVELOPE) as AgentEvent];
  };
  /** One batch of inputs, or the store's head once the run is over. */
  const take = (
    reading: Reading,
    next: readonly SessionViewInput[] | CommitOrdinal,
  ): AgentEvent[] => {
    if (typeof next === 'number') {
      reading.endAt = next;
      return [];
    }
    const readInput = (input: SessionViewInput): AgentEvent[] => {
      if (done(reading)) return [];
      if (input._tag === 'chunk') return chunkOf(reading, input);
      if (input._tag === 'drained') reading.drainedTo = input.cursor;
      return own(input) ? eventsOf(reading, input.event) : [];
    };
    const { history } = reading;
    if (history === null) return next.flatMap(readInput);
    for (const input of next) history.push(input);
    if (!next.some((input) => input._tag === 'replay.complete')) return [];
    // The whole history: read from the reader's activation on.
    reading.history = null;
    // The lifecycle the reader's activation is in starts at its
    // `run.activate`, whether or not it has ended since. That row is read:
    // the reader starts after it.
    const start = history.findLast(
      (input): input is Extract<SessionViewInput, { _tag: 'event' }> =>
        own(input) &&
        input.event.commit <= activation &&
        input.event.type === 'run.activate',
    )?.event;
    if (start !== undefined) {
      reading.seq = start.seq;
      reading.kinds.add(start.type);
    }
    return history.flatMap(readInput);
  };
  const over = Effect.exit(result).pipe(
    Effect.andThen(session.log.drained),
    Effect.andThen(Effect.sync(session.log.now)),
  );
  return Stream.suspend(() =>
    session.inputs({ aggregates: [{ id, fromSeq: 0 }], cursor: 0 }).pipe(
      Stream.merge(Stream.fromEffect(over)),
      Stream.mapAccum(
        (): Reading => ({
          history: [],
          seq: -1,
          kinds: new Set(),
          text: new Map(),
          drainedTo: -1,
          endAt: null,
          ended: false,
        }),
        (reading, next) => {
          const events = take(reading, next);
          return [reading, [{ events, last: done(reading) }]] as const;
        },
      ),
      Stream.takeUntil((read) => read.last),
      Stream.flatMap((read) => Stream.fromIterable(read.events)),
      Stream.onEnd(result),
    ),
  );
}
