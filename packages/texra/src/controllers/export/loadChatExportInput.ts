/** CLI and GUI chat exports use the same stored setup and conversation.
 *  HTML export reads a full trace through `assembleTrace`. */
import { Effect, Schema } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';
import type { ChatExportInput } from '@texra/controllers/export/chatExport/markdown';
import { TraceUnavailable } from '@texra/controllers/export/standaloneTraceHtml';
import type { SessionHistory } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';

/**
 * A stored run's export input could not be read: the run record read or the
 * completed-run conversation read failed. Both still answer with a bare
 * `Error` squashed from the database read below them, so this is the one tag
 * that names the fact for this module's callers; `cause` is that value
 * unchanged, so a caller's dialog classifies and words what the read
 * produced, exactly as it did when the bare error reached it.
 */
export class ChatExportInputUnreadable extends Schema.TaggedError<ChatExportInputUnreadable>()(
  'ChatExportInputUnreadable',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

function unreadable(cause: unknown): ChatExportInputUnreadable {
  return new ChatExportInputUnreadable({
    message: toErrorMessage(cause),
    cause,
  });
}

export const loadChatExportInput = Effect.fn('loadChatExportInput')(function* (
  id: RunId,
  session: SessionHistory,
): Effect.fn.Return<
  ChatExportInput,
  ChatExportInputUnreadable | TraceUnavailable
> {
  const { records } = session;
  const [setup, conversation] = yield* Effect.all(
    [records.readSetup(id), records.readConversation(id)],
    { concurrency: 2 },
  ).pipe(Effect.mapError(unreadable));
  if (!setup) return yield* new TraceUnavailable({ status: 'no_record' });
  if (!setup.config || conversation.length === 0)
    return yield* new TraceUnavailable({ status: 'no_rows' });

  return {
    timestamp: setup.launchedAt,
    description: setup.description,
    config: setup.config,
    nodes: conversation,
  };
});
