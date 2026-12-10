/**
 * Host-neutral loader for a stored run's chat export input.
 *
 * Both the CLI (`texra history show <id> --export`) and the progress-view
 * toolbar export need to read the same run triple (config,
 * conversation, meta) and assemble the same format-agnostic
 * {@link ChatExportInput} the markdown and LaTeX formatters consume (the HTML
 * export path uses `assembleTrace` instead), so the two hosts render a stored
 * conversation identically. This module is the single place that does that
 * read + assemble. A run with nothing to export fails with the HTML path's
 * {@link TraceUnavailable}, so each host words one status in one place for
 * every format (see
 * `runHistoryExport` in
 * `packages/cli/src/commands/history.ts` and
 * `writeTranscript` in
 * `packages/texra/src/controllers/progressView/ChatExportController.ts`).
 *
 * The conversation comes from the completed-run archive facade
 * (`readCompletedRunConversation`): the canonical transcript view owns completed-run
 * display and export.
 *
 */

import { Clock, Effect, Schema } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';
import type { ChatExportInput } from '@texra/controllers/export/chatExport/formatSpec';
import { TraceUnavailable } from '@texra/controllers/export/standaloneTraceHtml';
import type { Session } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';

/**
 * A stored run's export input could not be read: the run record read or the
 * completed-run conversation read failed. Both still answer with a bare
 * `Error` squashed from the database read below them, so this is the one tag
 * that names the fact for this module's callers; `cause` is that value
 * unchanged, so a caller's dialog classifies and words what the read
 * produced, exactly as it did when the bare error reached it.
 */
class ChatExportInputUnreadable extends Schema.TaggedError<ChatExportInputUnreadable>()(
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
  session: Session,
): Effect.fn.Return<
  ChatExportInput,
  ChatExportInputUnreadable | TraceUnavailable
> {
  const records = session.records(id);
  const [exists, config, conversation, view] = yield* Effect.all(
    [
      records.exists,
      records.readConfig,
      records.readConversation,
      session.view.read([]),
    ],
    { concurrency: 4 },
  ).pipe(Effect.mapError(unreadable));
  if (!exists) return yield* new TraceUnavailable({ status: 'no_record' });
  // A run that is no agent conversation (a process or a background script)
  // has no agent config: it holds no conversation this export writes.
  if (!config || conversation.length === 0)
    return yield* new TraceUnavailable({ status: 'no_rows' });

  const run = view.runs.get(id);
  return {
    timestamp: run ? run.launchedAt : yield* Clock.currentTimeMillis,
    description: run?.description ?? null,
    config,
    nodes: conversation,
  };
});
