/** The transcript rows agent code logs through an {@link AgentTrace}. */
import { Effect, Struct } from 'effect';
import { callFailureIn } from '@common/errors/failureVerdict';
import { logFailure } from '@logger/effectLog';
import {
  MESSAGE_TYPES,
  type CompactionActivityData,
  type CompactionActivityOutcome,
  type ContextManagementData,
  type FollowUpSender,
  type MediaAttachmentKind,
  type RunEndError,
  type StoredMedia,
} from '@shared/schemas';
import type { QueuedFollowUp } from '@shared/session/runRows';
import { followUpDisplay } from '@shared/subagentFollowup';
import type { AgentTrace } from '@shared/session/agentTrace';

/**
 * Log what a run failed on as an error row, with the `operation` it happened
 * in. `raised` is the error it was read from. What caused a failed call (the
 * vendor's raw response body) can echo the request, so it stays out of the row
 * and goes to the process log.
 */
export function logRunError(
  trace: AgentTrace,
  error: RunEndError,
  raised: unknown,
  operation?: string,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const failure = error.kind === 'model' ? error.failure : undefined;
    const message =
      error.kind === 'model' ? 'Model request failed' : error.message;
    yield* trace.error(message, {
      messageType: MESSAGE_TYPES.ERROR,
      data: { failure, operation },
    });
    const cause = failure && callFailureIn(raised)?.cause;
    if (cause !== undefined)
      yield* logFailure('agentTrace', `${message} (its cause)`)(cause);
  });
}

const COMPACTION_ACTIVITY_LOG_TEXT: Record<
  CompactionActivityData['state'],
  string
> = {
  started: 'Compacting conversation context',
  completed: 'Conversation context compaction completed',
  failed: 'Conversation context compaction failed',
  skipped: 'Conversation context compaction skipped',
};

/** How a compaction ended: its outcome, and what a completed one freed. */
type CompactionActivityEnd =
  | { readonly state: Exclude<CompactionActivityOutcome, 'completed'> }
  | Omit<
      Extract<CompactionActivityData, { state: 'completed' }>,
      'operationId'
    >;

/** Say that a context compaction started, and answer what says how it ended. */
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
 * `attachments` records each attached media file's kind, and `media` what a
 * follow-up attached, by address, which "Fork from here" carries.
 * `scriptDelivery` marks a script's delivery, which renderers draw as one.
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
    readonly from: FollowUpSender;
    readonly attachments?: readonly MediaAttachmentKind[];
    readonly media?: readonly StoredMedia[];
    readonly scriptDelivery?: boolean;
  },
): Effect.Effect<void> {
  const data = {
    from:
      from.kind === 'user' && from.source
        ? { kind: from.kind, source: Struct.omit(from.source, ['context']) }
        : from,
    ...(attachments?.length ? { attachments } : {}),
    ...(media?.length ? { media } : {}),
    ...(scriptDelivery === true ? { scriptDelivery } : {}),
  };
  return trace.info(message, {
    messageType: MESSAGE_TYPES.USER_MESSAGE,
    data,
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

/**
 * Emit a context-management event. Built from token counts, never from provider
 * or tool text, so no secret can reach this row; keep it that way.
 */
export const logContextManagementEvent = (
  trace: AgentTrace,
  text: string,
  data: ContextManagementData,
) => trace.info(text, { messageType: MESSAGE_TYPES.CONTEXT_MANAGEMENT, data });
