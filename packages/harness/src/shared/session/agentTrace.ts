/**
 * A run's trace: what a run says of itself while it works, each event a row
 * of its transcript. {@link AgentTrace.emit} is the one way in and every
 * other method builds an event for it. A diagnostic is no event: it is
 * `Effect.logDebug`, which the process log takes.
 *
 * App-specific helpers (`logRunError`, `logUserMessage`, …) are plain
 * functions in `traceLogs.ts` over this interface; there is no host subtype.
 */
import { Effect, Ref, Result, Schema, type Scope, Stream } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { raisedBy } from '@logger/formatLogData';
import {
  MESSAGE_TYPES,
  ToolCardEndSchema,
  formatIssuesForDiagnostics,
  toJsonValue,
  type RunId,
  type ToolCallStatus,
  type EditRecord,
  type ToolCardEnd,
  type ProcessOutputStream,
  type ToolUseLog,
} from '@shared/schemas';
import type { LogOptions } from '@shared/schemas/logPayload';
import type { NonStateDraft } from '@shared/session/sessionEvents';
import type { AgentEvent, StoredAgentEvent } from '@shared/session/agentEvent';
import { truncateSummary } from '@utils/text/stringUtils';

/**
 * One tool call's card, for a caller that runs the call outside the run
 * loop (an external agent's own tools).
 */
export interface ToolCardHandle {
  /**
   * Show the call's latest log, made from the one the card last showed: an
   * `in_progress` status keeps the card open, any other closes it, and a log
   * without a status closes it as completed.
   */
  readonly update: (
    next: (shown: ToolUseLog) => ToolUseLog,
  ) => Effect.Effect<void>;
  /**
   * Close the card as failed if it is still open, keeping what it last
   * showed: the caller's turn ended before the call reported. A closed card
   * is left as it closed.
   */
  readonly failIfOpen: Effect.Effect<void>;
}

export interface AgentTrace {
  readonly emit: (event: StoredAgentEvent) => Effect.Effect<void>;
  readonly info: (message: string, options?: LogOptions) => Effect.Effect<void>;
  readonly warn: (message: string, options?: LogOptions) => Effect.Effect<void>;
  readonly error: (
    message: string,
    options?: LogOptions,
  ) => Effect.Effect<void>;
  /** A chunk of a process run's output, on its stream (`process.output`). */
  readonly output: (
    stream: ProcessOutputStream,
    text: string,
  ) => Effect.Effect<void>;
  /**
   * Open a tool call's card with its first log (`tool.start`). A log whose
   * status is already terminal opens and closes the card at once; one without
   * a status, or `in_progress`, leaves it open for `update`.
   */
  readonly openToolCard: (log: ToolUseLog) => Effect.Effect<ToolCardHandle>;
}

/** The trace that hands each event to `emit`. */
export const agentTrace = (emit: AgentTrace['emit']): AgentTrace => {
  const log =
    (level: Extract<StoredAgentEvent, { type: 'log' }>['level']) =>
    (message: string, { data, messageType }: LogOptions = {}) =>
      emit({
        type: 'log',
        level,
        message,
        // JSON RPC encodes an explicit undefined as null, a different payload.
        ...(data === undefined ? {} : { data: toJsonValue(raisedBy(data)) }),
        messageType,
      });
  return {
    emit,
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    output: (stream, text) => emit({ type: 'process.output', stream, text }),
    openToolCard: Effect.fnUntraced(function* (first) {
      const logId = crypto.randomUUID();
      const status = first.status ?? 'in_progress';
      yield* emit({
        type: 'tool.start',
        logId,
        toolName: first.toolName,
        input: toJsonValue(first.input),
        ...(first.card ? { card: first.card } : {}),
      });
      const card = yield* Ref.make({
        log: first,
        open: status === 'in_progress',
      });
      const show = Effect.fnUntraced(function* (
        log: ToolUseLog,
        status: ToolCallStatus,
      ) {
        yield* Ref.set(card, { log, open: status === 'in_progress' });
        const end = yield* cardEnd(log, status);
        yield* emit({ type: 'tool.end', logId, ...end });
      }, Effect.uninterruptible);
      // A `tool.start` holds the name, input and card; what else the log
      // states (a running tool's summary or output so far) is its first
      // `tool.end`, as a later update's would be.
      if (
        status !== 'in_progress' ||
        first.summary !== undefined ||
        first.output !== undefined ||
        first.error !== undefined ||
        first.exitCode !== undefined
      )
        yield* show(first, status);
      return {
        update: Effect.fnUntraced(function* (next) {
          const log = next((yield* Ref.get(card)).log);
          yield* show(log, log.status ?? 'completed');
        }),
        failIfOpen: Effect.flatMap(Ref.get(card), ({ log, open }) =>
          open
            ? show(
                {
                  ...log,
                  error: 'The turn ended before this tool reported.',
                },
                'failed',
              )
            : Effect.void,
        ),
      };
    }),
  };
};

/** The trace of a run, open for the run's scope, its end included: an event
 *  emitted after that goes nowhere, since the run it would describe has
 *  ended. */
export const openTrace = (
  emit: AgentTrace['emit'],
): Effect.Effect<AgentTrace, never, Scope.Scope> =>
  Effect.map(
    Effect.acquireRelease(Ref.make(true), (open) => Ref.set(open, false)),
    (open) =>
      agentTrace((event) =>
        Effect.flatMap(Ref.get(open), (isOpen) =>
          isOpen ? emit(event) : Effect.void,
        ),
      ),
  );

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
  { status: _status, edits, ...log }: ToolUseLog,
  status: ToolCallStatus,
): Effect.Effect<{
  readonly status: ToolCallStatus;
  readonly log: ToolCardEnd;
  readonly edits?: readonly EditRecord[];
}> {
  const json = toJsonValue(log);
  const decoded = Schema.decodeUnknownResult(ToolCardEndSchema)(json);
  if (Result.isSuccess(decoded))
    return Effect.succeed({
      status,
      log: decoded.success,
      ...(status === 'completed' && edits?.length && { edits }),
    });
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
  return Effect.logWarning(
    `Tool card of "${toolName}" rejected: ${error}`,
  ).pipe(
    withLogChannel('AgentTrace'),
    Effect.as({
      status: status === 'in_progress' ? status : 'failed',
      log: {
        toolName,
        ...(log.input === undefined ? {} : { input: toJsonValue(log.input) }),
        error,
      },
    }),
  );
}

/** A trace event on the aggregate of the run that said it. */
export const runEventDraft = (
  runId: RunId,
  event: StoredAgentEvent,
): NonStateDraft => ({ ...event, aggregateId: runId });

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
