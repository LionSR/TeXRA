/**
 * AgentTrace — agent-general SDK surface.
 *
 * Discriminated-event channel for an agent run. Every {@link AgentEvent}
 * reaches the sink the trace was built with ({@link AgentTraceSink}). Every
 * other method on this interface but `debug` is sugar over `emit()` so the
 * trace channel remains a single source of truth; a debug entry goes to the
 * process log.
 *
 * App-specific helpers (`logSdkError`, `logUserMessage`, …) are plain
 * functions in `traceLogs.ts` that operate on this interface — there is no
 * host subtype. SDK consumers program directly against `AgentTrace`.
 */

import type {
  ProcessOutputStream,
  StreamKind,
  ToolUseLog,
} from '@shared/schemas';
import type { LogOptions } from '@shared/schemas/logPayload';

import type { AgentEvent } from '@shared/session/agentEvent';

/** The sink the trace was built with: it receives every event emitted on
 *  the trace until the trace closes. */
export type AgentTraceSink = (event: AgentEvent) => void;

/** Handle returned by `openStream`: the stream's text, live only. */
export interface StreamHandle {
  /** Append text (`stream.chunk`); the first non-empty text opens the
   *  stream (`stream.start`). */
  append(text: string): void;
  /**
   * End the stream when nothing will fill its row (`stream.end`): its row
   * closes on the text it streamed. A stream that had no text emits
   * nothing. Idempotent.
   */
  end(): void;
}

/**
 * Handle returned by `openToolCard`: one tool call's card, for a caller that
 * runs the call outside the run loop (an external agent's own tools).
 */
export interface ToolCardHandle {
  /** The log the card last showed. */
  readonly log: ToolUseLog;
  /**
   * Show the call's latest log: an `in_progress` status keeps the card open,
   * any other closes it, and a log without a status closes it as completed.
   */
  update(log: ToolUseLog): void;
  /**
   * Close the card as failed if it is still open, keeping what it last
   * showed: the caller's turn ended before the call reported. A closed card
   * is left as it closed.
   */
  failIfOpen(): void;
}

/**
 * Agent-general SDK surface. Every method but `debug` reduces to `emit()`
 * so the trace channel is a single source of truth. App-specific helpers
 * are plain functions over this interface.
 */
export interface AgentTrace {
  // ─── SSoT primitives ────────────────────────────────────────────────
  emit(event: AgentEvent): void;

  // ─── Plain logging (sugar over emit) ────────────────────────────────
  /** A diagnostic for the process log, as `Effect.logDebug` writes one:
   *  never a row of the run. */
  debug(message: string, options?: LogOptions): void;
  info(message: string, options?: LogOptions): void;
  warn(message: string, options?: LogOptions): void;
  error(message: string, options?: LogOptions): void;
  /** A chunk of a process run's output, on its stream (`process.output`). */
  output(stream: ProcessOutputStream, text: string): void;

  // ─── Stream handles ─────────────────────────────────────────────────
  /**
   * Open a live stream on the transcript row `id`: a model's thinking or its
   * answer. Nothing of it is stored; what a run keeps of a model's text is
   * its response row, which fills the same row (`responseStreamId`). Its
   * `stream.start` waits for the first non-empty chunk: subscribers read
   * it as "this phase began" (a thinking stream drives a "model is
   * thinking" indicator), so a stream opened at request setup announces no
   * phase that never happens.
   */
  openStream(kind: StreamKind, id: string): StreamHandle;
  /**
   * Open a tool call's card with its first log (`tool.start`). A log whose
   * status is already terminal opens and closes the card at once; one without
   * a status, or `in_progress`, leaves it open for `update`.
   */
  openToolCard(log: ToolUseLog): ToolCardHandle;
}
