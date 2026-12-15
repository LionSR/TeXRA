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
 * what a run keeps of a model's text is its response row. The terminal `run.end` row is
 * not a trace case: the storage finalizer writes it once, and the in-memory
 * `ResultEvent` below is that row named by its run.
 *
 * Display text rides a log case (`trace.info(text, { messageType, data })`)
 * with a core message type; a plugin's own facts are `plugin.fact` rows
 * (`ToolResult.facts`), never a log payload.
 */
import type {
  RunId,
  SessionRowDraft,
  StreamKind,
  TRACE_ROW_TYPES,
} from '@shared/schemas';

/** One session case as the trace carries it, distributive over `T`: an
 *  {@link AgentEvent} case, or the `run.end` a {@link ResultEvent} names. A
 *  row the run's state is applied from is never one: the trace is the
 *  display door, and those rows commit through the run's cell
 *  (`runEventDraft`, typed to a `NonStateDraft`, refuses any other). */
export type TraceRow<T extends (typeof TRACE_ROW_TYPES)[number] | 'run.end'> =
  T extends unknown
    ? Omit<Extract<SessionRowDraft, { type: T }>, 'aggregateId'>
    : never;

/**
 * The terminal fact as the runtime hands it to in-process consumers
 * (`presentTerminalResult`): the `run.end` row named by
 * its run. Not an {@link AgentEvent} case: the row is written once by the
 * run's end (`endRunRows`, `agent/storage/runLifecycle.ts`), never emitted on
 * a trace.
 */
export type ResultEvent = TraceRow<'run.end'> & { readonly runId: RunId };

/**
 * A stream opens on its first text: a model's thinking or its answer, live
 * only. `runEventDraft` returns null for it, as for the chunk and the end.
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

/** Discriminated union of every event the SDK surface emits. */
export type AgentEvent =
  | TraceRow<(typeof TRACE_ROW_TYPES)[number]>
  | StreamStartEvent
  | StreamChunkEvent
  | StreamEndEvent;
