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
import { Effect, Struct } from 'effect';

// Local imports
import {
  classifyAgentError,
  normalizeProviderError,
} from '@common/errors/sdkError/providerErrorFormat';
import { logFailure } from '@logger/effectLog';
import {
  MESSAGE_TYPES,
  type CompactionActivityData,
  type CompactionActivityOutcome,
  type ContextManagementData,
  type ErrorLogData,
  type FollowUpSender,
  type MediaAttachmentKind,
  type ModelFailure,
  type StoredMedia,
} from '@shared/schemas';

import type { QueuedFollowUp } from '@shared/session/runRows';
import { followUpDisplay } from '@shared/subagentFollowup';
import type { AgentTrace } from './AgentTrace';

// ─── Error / progress / internal ────────────────────────────────────────

/** Emit an error as a structured error log, with the `operation` it
 *  happened in. */
export function logSdkError(
  trace: AgentTrace,
  message: string,
  err: unknown,
  operation: string,
): Effect.Effect<void> {
  return Effect.andThen(
    logErrorData(trace, message, buildErrorLogData(err, operation)),
    logProviderBody(message, normalizeProviderError(err).rawErrorBody),
  );
}

/** Log a model call's failure: its verdict on the stream log, the vendor's
 *  raw response body on the process log only. */
export function logProviderError(
  trace: AgentTrace,
  message: string,
  failure: ModelFailure,
  rawErrorBody: unknown,
): Effect.Effect<void> {
  return Effect.andThen(
    logErrorData(trace, message, { failure }),
    logProviderBody(message, rawErrorBody),
  );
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
const logErrorData = (trace: AgentTrace, message: string, data: ErrorLogData) =>
  trace.error(message, { messageType: MESSAGE_TYPES.ERROR, data });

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
      'operationId'
    >;

/** Say that a context compaction started, and answer what says how it
 *  ended. */
export const startCompactionActivity = Effect.fnUntraced(function* (
  trace: AgentTrace,
) {
  const operationId = `compaction-${crypto.randomUUID()}`;
  const say = (
    activity: CompactionActivityEnd | { readonly state: 'started' },
  ) =>
    trace.info(COMPACTION_ACTIVITY_LOG_TEXT[activity.state], {
      messageType: MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY,
      data: { operationId, ...activity } satisfies CompactionActivityData,
    });
  yield* say({ state: 'started' });
  return (end: CompactionActivityEnd) => say(end);
});

/**
 * Echo a user instruction back into the transcript at the run boundary.
 * `attachments` records each attached media file's kind (not bytes) so the
 * archived conversation can render `[image attachment]` / `[document
 * attachment]` markers for media that only ever reached the provider
 * message, and `media` what a follow-up attached, by address, which
 * "Fork from here" carries into the fork's composer. `scriptDelivery` marks
 * a script's delivery (`UserMessagePayloadSchema`), which renderers draw as
 * one.
 */
export function logUserMessage(
  trace: AgentTrace,
  message: string,
  {
    from,
    attachments,
    media,
    scriptDelivery,
  }: {
    /** Who sent it; the person when absent. */
    readonly from?: FollowUpSender;
    readonly attachments?: readonly MediaAttachmentKind[];
    readonly media?: readonly StoredMedia[];
    readonly scriptDelivery?: boolean;
  } = {},
): Effect.Effect<void> {
  const data = {
    ...(from?.kind === 'user' && from.source
      ? {
          from: {
            kind: from.kind,
            source: Struct.omit(from.source, ['context']),
          },
        }
      : from
        ? { from }
        : {}),
    ...(attachments?.length ? { attachments } : {}),
    ...(media?.length ? { media } : {}),
    ...(scriptDelivery === true ? { scriptDelivery } : {}),
  };
  return trace.info(message, {
    messageType: MESSAGE_TYPES.USER_MESSAGE,
    ...(Object.keys(data).length > 0 ? { data } : {}),
  });
}

/** Trace a message its run read, with its sender and display text and the
 *  `attachments` kinds its media became. A child's XML envelope is for the
 *  model only. */
export const logFollowUp = (
  logger: AgentTrace,
  { content }: QueuedFollowUp,
  attachments?: readonly MediaAttachmentKind[],
) =>
  logUserMessage(logger, followUpDisplay(content), {
    from: content.from,
    attachments,
    ...('delivery' in content
      ? { scriptDelivery: content.delivery.summary !== undefined }
      : { media: content.media }),
  });

// ─── Category rows ──────────────────────────────────────────────────────

/**
 * Emit a context-management event. Its one producer, the output-budget clamp
 * in `ModelInvoker`, builds `text` and `data` from token counts, never from
 * provider or tool text, so no secret can reach this row; keep it that way.
 */
export const logContextManagementEvent = (
  trace: AgentTrace,
  text: string,
  data: ContextManagementData,
) => trace.info(text, { messageType: MESSAGE_TYPES.CONTEXT_MANAGEMENT, data });

/** What an error row carries: a model failure's verdict, else the error's
 *  message, with where it happened. */
function buildErrorLogData(err: unknown, operation: string): ErrorLogData {
  const found = classifyAgentError(err);
  if (found.kind === 'model') return { failure: found.failure, operation };
  return { message: found.message, operation };
}
