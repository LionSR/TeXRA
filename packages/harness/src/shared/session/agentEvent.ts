/**
 * AgentEvent — discriminated union of everything that happens during a run.
 *
 * This is the agent-general SDK contract. Adding a new event type yields
 * an exhaustive-switch error in every subscriber until handled.
 *
 * The vocabulary is declared once, as Effect Schema, in
 * the session event schema (the trace cases are spliced in there). Every case below is that
 * declaration minus the aggregate qualification: the aggregate is the run,
 * and `runEventDraft` adds it back at publication. The cases the session
 * layer does not store are a stream's (`stream.start`, `stream.chunk`,
 * `stream.end`): live only, its text travels through the session graph, and
 * what a run keeps of a model's text is its response row. The storage
 * finalizer writes `run.end` once. The session presents the outcome and
 * the run's result reader retrieves the output on request.
 *
 * Display text rides a log case (`trace.info(text, { messageType, data })`)
 * with a core message type; a plugin's own facts are `plugin.fact` rows
 * (`ToolResult.facts`), never a log payload.
 */
import type {
  SessionRowDraft,
  StreamKind,
  TRACE_ROW_TYPES,
} from '@shared/schemas';

/** A trace case or the terminal draft before it is assigned to a run.
 *  Only trace cases are {@link AgentEvent}s. */
export type TraceRow<T extends (typeof TRACE_ROW_TYPES)[number] | 'run.end'> =
  T extends unknown
    ? Omit<Extract<SessionRowDraft, { type: T }>, 'aggregateId'>
    : never;

/**
 * A stream opens on its first text: a model's thinking or its answer. No
 * event of a stream is stored.
 */
export interface StreamStartEvent {
  readonly type: 'stream.start';
  readonly id: string;
  readonly kind: StreamKind;
}

/** Text appended to an open stream, or to a tool card's output. */
export interface StreamChunkEvent {
  readonly type: 'stream.chunk';
  readonly id: string;
  readonly text: string;
}

/** A stream ended: nothing more is appended to it. Live, a model's stream
 *  ends so when its attempt failed (a committed response fills the
 *  stream's row instead); read back, when its response committed. */
export interface StreamEndEvent {
  readonly type: 'stream.end';
  readonly id: string;
}

/** What a run says of itself, stored as a row of its transcript. */
export type StoredAgentEvent = TraceRow<(typeof TRACE_ROW_TYPES)[number]>;

/** Discriminated union of every event a run's reader is handed. */
export type AgentEvent =
  | StoredAgentEvent
  | StreamStartEvent
  | StreamChunkEvent
  | StreamEndEvent;
