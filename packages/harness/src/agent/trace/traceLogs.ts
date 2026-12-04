/**
 * Logging sugar over {@link AgentTrace}, as plain functions.
 *
 * Every helper takes the trace as its first argument and reduces to a
 * single primitive call (`info` / `warn` / `error` / `emit`).
 * Agent code uses these instead of the bigger
 * `error(msg, { data: buildErrorLogData(...), messageType })` blocks so
 * call sites stay 1 line.
 *
 * The transcript projection renders `level=error` with `messageType: ERROR` as
 * an error row.
 */
// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  failureIn,
  normalizeProviderError,
} from '@common/errors/sdkError/providerErrorFormat';
import { logFailure } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';
import {
  MESSAGE_TYPES,
  type CompactionActivityData,
  type CompactionActivityOutcome,
  type ContextManagementData,
  type ErrorContext,
  type ErrorLogData,
  type FollowUpSender,
  type MediaAttachmentKind,
  type ModelFailure,
  type ScriptDeliverySummary,
  type StoredMedia,
} from '@shared/schemas';

import type { AgentTrace } from './AgentTrace';

// ─── Error / progress / internal ────────────────────────────────────────

/** Serialize an error + context and emit it as a structured error log. */
export function logSdkError(
  trace: AgentTrace,
  message: string,
  err: unknown,
  context?: ErrorContext,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    logErrorData(trace, message, buildErrorLogData(err, context));
    return logProviderBody(message, normalizeProviderError(err).rawErrorBody);
  });
}

/** Log a model call's failure: its verdict on the stream log, the vendor's
 *  raw response body on the process log only. */
export function logProviderError(
  trace: AgentTrace,
  message: string,
  failure: ModelFailure,
  rawErrorBody: unknown,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    logErrorData(trace, message, { failure });
    return logProviderBody(message, rawErrorBody);
  });
}

/** The provider's raw response body stays out of the stream log and every
 *  session row, since it can echo the request; it is a diagnostic for the
 *  process log. */
function logProviderBody(message: string, body: unknown): Effect.Effect<void> {
  return body === undefined
    ? Effect.void
    : logFailure('agentTrace', `${message} (provider response body)`)(body);
}

/** Emit an error log row. The vendor's raw body never rides `data`. */
function logErrorData(
  trace: AgentTrace,
  message: string,
  data: ErrorLogData,
): void {
  trace.error(message, { messageType: MESSAGE_TYPES.ERROR, data });
}

const COMPACTION_ACTIVITY_LOG_TEXT: Record<
  CompactionActivityData['state'],
  string
> = {
  started: 'Compacting conversation context',
  completed: 'Conversation context compaction completed',
  failed: 'Conversation context compaction failed',
  cancelled: 'Conversation context compaction cancelled',
  skipped: 'Conversation context compaction skipped',
};

/** How a compaction ended: its outcome, and what a completed one freed. */
type CompactionActivityEnd =
  | { readonly state: Exclude<CompactionActivityOutcome, 'completed'> }
  | Omit<
      Extract<CompactionActivityData, { state: 'completed' }>,
      'activity' | 'operationId'
    >;

interface CompactionActivityOperation {
  /** Emit the first terminal result; later calls are no-ops. */
  finish(end: CompactionActivityEnd): void;
}

/** Start one idempotently-terminalized context-compaction operation. */
export function startCompactionActivity(
  trace: AgentTrace,
): CompactionActivityOperation {
  const operationId = `compaction-${crypto.randomUUID()}`;
  let finished = false;
  const emit = (
    end: CompactionActivityEnd | { readonly state: 'started' },
  ): void => {
    trace.info(COMPACTION_ACTIVITY_LOG_TEXT[end.state], {
      messageType: MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY,
      data: {
        activity: 'context_compaction',
        operationId,
        ...end,
      } satisfies CompactionActivityData,
    });
  };

  emit({ state: 'started' });
  return {
    finish: (end) => {
      if (finished) return;
      finished = true;
      emit(end);
    },
  };
}

/**
 * Echo a user instruction back into the transcript at the run boundary.
 * `attachments` records each attached media file's kind (not bytes) so the
 * archived conversation can render `[image attachment]` / `[document
 * attachment]` markers for media that only ever reached the provider
 * message, and `media` what a follow-up attached, by address, which
 * "Fork from here" carries into the fork's composer. `scriptSummary` carries
 * a script delivery's typed presentation facts beside the row text
 * (`UserMessagePayloadSchema`), so renderers never re-parse them out of the
 * text.
 */
export function logUserMessage(
  trace: AgentTrace,
  message: string,
  {
    from,
    attachments,
    media,
    scriptSummary,
  }: {
    /** Who sent it; the person when absent. */
    readonly from?: FollowUpSender;
    readonly attachments?: readonly MediaAttachmentKind[];
    readonly media?: readonly StoredMedia[];
    readonly scriptSummary?: ScriptDeliverySummary;
  } = {},
): void {
  const data = {
    ...(from !== undefined && from.kind !== 'user' ? { from } : {}),
    ...(attachments?.length ? { attachments } : {}),
    ...(media?.length ? { media } : {}),
    ...(scriptSummary ? { scriptSummary } : {}),
  };
  trace.info(message, {
    messageType: MESSAGE_TYPES.USER_MESSAGE,
    ...(Object.keys(data).length > 0 ? { data } : {}),
  });
}

// ─── Category rows ──────────────────────────────────────────────────────

/**
 * Emit a context-management event. Its one producer, the output-budget clamp
 * in `ModelInvoker`, builds `text` and `data.details` from token counts and
 * its own label, never from provider or tool text, so no secret can reach
 * this row; keep it that way.
 */
export function logContextManagementEvent(
  trace: AgentTrace,
  text: string,
  data: ContextManagementData,
): void {
  trace.info(text, { messageType: MESSAGE_TYPES.CONTEXT_MANAGEMENT, data });
}

/** What an error row carries: a model failure's verdict, else the error's
 *  message, with where it happened. */
function buildErrorLogData(err: unknown, context?: ErrorContext): ErrorLogData {
  const found = failureIn(err);
  const where = {
    ...(context?.operation !== undefined && { operation: context.operation }),
    ...(context?.model !== undefined && { model: context.model }),
  };
  if (found.kind === 'model') return { failure: found.failure, ...where };
  const rawMessage = toErrorMessage(err);
  return {
    message: found.message,
    ...(rawMessage !== found.message && { rawMessage }),
    ...where,
  };
}
