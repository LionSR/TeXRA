/**
 * Default in-process implementation of {@link AgentTrace}.
 *
 * This is the agent-general core: no app-specific sugar; the message types
 * are the only product vocabulary it takes. Product-specific helpers are plain
 * functions in `traceLogs.ts` over the {@link AgentTrace} interface.
 *
 * It also owns how its streams read back: `responseText` picks the answer's
 * text out of the chunks it emits.
 *
 * Every event reaches the one sink the trace was built with, until it
 * closes; a sink that throws is logged and does not break the run.
 */
import { Effect, Result, Schema, Stream } from 'effect';

import { raisedBy } from '@logger/formatLogData';
import { writeLogLine } from '@logger/logSink';
import {
  MESSAGE_TYPES,
  ToolCardEndSchema,
  formatIssuesForDiagnostics,
  toJsonValue,
  type RunId,
  type ToolCallStatus,
  type ToolCardEnd,
  type ProcessOutputStream,
  type StreamKind,
  type ToolUseLog,
} from '@shared/schemas';
import type { LogOptions } from '@shared/schemas/logPayload';
import type { NonStateDraft } from '@shared/session/sessionEvents';
import type { AgentEvent } from '@shared/session/agentEvent';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { truncateSummary } from '@utils/text/stringUtils';

import type {
  AgentTrace,
  AgentTraceSink,
  StreamHandle,
  ToolCardHandle,
} from './AgentTrace';

const CHANNEL = 'TraceEmitter';

export class TraceEmitter implements AgentTrace {
  /** The sink this trace was built with; null once it closed. */
  private sink: AgentTraceSink | null;

  constructor(sink: AgentTraceSink) {
    this.sink = sink;
  }

  /** The trace of a run, open for the run's scope, its end included: an
   *  event emitted after that reaches no sink, since the run it would
   *  describe has ended. */
  static readonly open = (sink: AgentTraceSink) =>
    Effect.acquireRelease(
      Effect.sync(() => new TraceEmitter(sink)),
      (trace) =>
        Effect.sync(() => {
          trace.sink = null;
        }),
    );

  // ─── SSoT primitives ───────────────────────────────────────────────

  emit(event: AgentEvent): void {
    if (this.sink === null) return;
    try {
      this.sink(event);
    } catch (err) {
      // A misbehaving sink must not break the run. Write the entry to the
      // host log sink directly (not back through this emitter, and not
      // through a fiber: `emit` is the trace's one synchronous publication
      // point) so a throwing sink is diagnosable without recursing into the
      // trace stream, at `warn`: a sink fault swallowed at `debug` would
      // degrade silently.
      writeLogLine(
        CHANNEL,
        `Trace sink threw while handling event: ${toErrorMessage(err)}`,
      );
    }
  }

  // ─── Plain logging ─────────────────────────────────────────────────

  info(message: string, options: LogOptions = {}): void {
    this.emitLog('info', message, options);
  }

  warn(message: string, options: LogOptions = {}): void {
    this.emitLog('warn', message, options);
  }

  /** A chunk of a process run's output, on its stream. */
  output(stream: ProcessOutputStream, text: string): void {
    this.emit({ type: 'process.output', stream, text });
  }

  error(message: string, options: LogOptions = {}): void {
    this.emitLog('error', message, options);
  }

  private emitLog(
    level: Extract<AgentEvent, { type: 'log' }>['level'],
    message: string,
    options: LogOptions,
  ): void {
    this.emit({
      type: 'log',
      level,
      message,
      // JSON RPC encodes an explicit undefined as null, a different payload.
      ...(options.data === undefined
        ? {}
        : { data: toJsonValue(raisedBy(options.data)) }),
      messageType: options.messageType,
    });
  }

  // ─── Streams ───────────────────────────────────────────────────────

  openStream(kind: StreamKind, id: string): StreamHandle {
    let started = false;
    let ended = false;
    return {
      append: (text) => {
        if (ended || !text) return;
        if (!started) this.emit({ type: 'stream.start', id, kind });
        started = true;
        this.emit({ type: 'stream.chunk', id, text });
      },
      end: () => {
        if (!ended && started) this.emit({ type: 'stream.end', id });
        ended = true;
      },
    };
  }

  // ─── Tool cards ────────────────────────────────────────────────────

  openToolCard(log: ToolUseLog): ToolCardHandle {
    const logId = crypto.randomUUID();
    this.emit({
      type: 'tool.start',
      logId,
      toolName: log.toolName,
      input: toJsonValue(log.input),
      ...(log.card ? { card: log.card } : {}),
    });
    const status = log.status ?? 'in_progress';
    const running = status === 'in_progress';
    // A `tool.start` holds the name, input and card; what else the log
    // states (a running tool's summary or output so far) is its first
    // `tool.end`, as a later update's would be.
    if (
      !running ||
      log.summary !== undefined ||
      log.output !== undefined ||
      log.error !== undefined ||
      log.exitCode !== undefined
    )
      this.emit({ type: 'tool.end', logId, ...cardEnd(log, status) });
    return new ToolCardHandleImpl(this, logId, log, running);
  }
}

/**
 * What a card's tool stated, as its `tool.end` stores it: parsed once here,
 * where a plugin's log enters the trace, with its input and output as JSON
 * and no status (the row states it). A log the schema rejects (a plugin's
 * JavaScript is not held to its types) never throws out of the plugin's
 * call: it is logged at warn and the card keeps its name and input, with a
 * bounded diagnostic naming the invalid fields, never their values, as its
 * error; it reads failed unless it says it is still running.
 */
function cardEnd(
  { status: _status, ...log }: ToolUseLog,
  status: ToolCallStatus,
): { readonly status: ToolCallStatus; readonly log: ToolCardEnd } {
  const json = toJsonValue(log);
  const decoded = Schema.decodeUnknownResult(ToolCardEndSchema)(json);
  if (Result.isSuccess(decoded)) return { status, log: decoded.success };
  const fields = [
    ...new Set(
      formatIssuesForDiagnostics(decoded.failure)
        .map((issue) => issue.path)
        .filter((path) => path.length > 0),
    ),
  ];
  const error = truncateSummary(
    `Malformed tool payload (${fields.length > 0 ? `invalid ${fields.join(', ')}` : 'unparseable payload'})`,
    160,
  );
  const toolName = typeof log.toolName === 'string' ? log.toolName : '';
  writeLogLine(CHANNEL, `Tool card of "${toolName}" rejected: ${error}`);
  return {
    status: status === 'in_progress' ? status : 'failed',
    log: {
      toolName,
      ...(log.input === undefined ? {} : { input: toJsonValue(log.input) }),
      error,
    },
  };
}

class ToolCardHandleImpl implements ToolCardHandle {
  private readonly trace: TraceEmitter;
  private readonly logId: string;
  log: ToolUseLog;
  private open: boolean;

  constructor(
    trace: TraceEmitter,
    logId: string,
    log: ToolUseLog,
    open: boolean,
  ) {
    this.trace = trace;
    this.logId = logId;
    this.log = log;
    this.open = open;
  }

  update(log: ToolUseLog): void {
    const status = log.status ?? 'completed';
    this.log = log;
    this.open = status === 'in_progress';
    this.trace.emit({
      type: 'tool.end',
      logId: this.logId,
      ...cardEnd(log, status),
    });
  }

  failIfOpen(): void {
    if (!this.open) return;
    const { status: _status, ...log } = this.log;
    this.update({
      ...log,
      error: 'The turn ended before this tool reported.',
      status: 'failed',
    });
  }
}

/** A source trace fact on its run aggregate; a stream's events are live
 *  only, never a row. */
export function runEventDraft(
  runId: RunId,
  event: AgentEvent,
): NonStateDraft | null {
  switch (event.type) {
    case 'stream.start':
    case 'stream.chunk':
    case 'stream.end':
      return null;
    default:
      return { ...event, aggregateId: runId };
  }
}

/**
 * The model's answer text out of a run's events, chunk by chunk as it
 * streams: `run.events.pipe(responseText)`.
 *
 * A `stream.chunk` names only its stream, and a run streams more than its
 * answer: the model's thinking and what a running tool prints are chunks
 * too. This keeps the chunks of the streams that opened as a model response
 * and drops the rest. A response read back after it streamed (`Run.events`
 * of a run that has answered) arrives as one chunk of its text. A model
 * call that fails and is retried has already streamed its partial answer;
 * the retry's answer follows it.
 */
export const responseText = <E, R>(
  events: Stream.Stream<AgentEvent, E, R>,
): Stream.Stream<string, E, R> =>
  events.pipe(
    Stream.mapAccum(
      // Each open response stream.
      () => new Set<string>(),
      (answers, event): readonly [Set<string>, readonly string[]] => {
        switch (event.type) {
          case 'stream.start':
            if (event.kind === MESSAGE_TYPES.MODEL_RESPONSE)
              answers.add(event.id);
            return [answers, []];
          case 'stream.chunk':
            return [answers, answers.has(event.id) ? [event.text] : []];
          case 'stream.end':
            answers.delete(event.id);
            return [answers, []];
          default:
            return [answers, []];
        }
      },
    ),
  );
