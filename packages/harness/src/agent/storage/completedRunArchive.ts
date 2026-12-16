/** Completed-run display reads, keyed by run id. */
import { Effect, absurd } from 'effect';
import { formatToolResultAsText } from '@tools/core/toolResultText';
import {
  formatConversationMessage,
  stringifyConversationValue,
} from '@shared/transcript/conversationFormat';

import type { RunId, ToolCallLog, ExportNode } from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog } from '@shared/session/runHistory';
import type { TranscriptView } from '@shared/session/sessionView';
import { buildRunTranscript } from '@shared/session/transcriptUpdate';
import { CUT_BY_RUN_END_NOTE } from '@shared/transcript/transcriptRow';

// ============================================================================
// Conversation
// ============================================================================

/**
 * A call's `tool-result` node, when it has a result: the text the model read
 * and the structured `value` the call recorded, if any, from its stored
 * result; for a card without one (an agent-CLI child's), what its tool
 * stated. Image blocks inside a tool result are deliberately not
 * reconstructed here; attachment bytes never reach the transcript row.
 */
function toolResultNodes(tool: ToolCallLog): ExportNode[] {
  const node = (text: string): ExportNode[] => [{ kind: 'tool-result', text }];
  const { result } = tool;
  if (result !== undefined)
    return [
      {
        kind: 'tool-result',
        text: formatToolResultAsText(result),
        ...(result.status === 'executed' &&
          result.value !== undefined && { value: result.value }),
      },
    ];
  if (tool.error !== undefined) return node(tool.error);
  if (typeof tool.output === 'string') return node(tool.output);
  if (tool.output !== undefined)
    return node(stringifyConversationValue(tool.output));
  return tool.summary === undefined ? [] : node(tool.summary);
}

/**
 * Map one transcript row to conversation nodes. Exhaustive over the row
 * kinds: the transcript is the single completed-run record, so every kind
 * must carry an explicit map-or-skip decision here; adding a new kind without
 * deciding fails to compile (`absurd`), instead of silently dropping
 * conversation content.
 */
function conversationNodesForRow(
  row: TranscriptView['rows'][number],
): ExportNode[] {
  switch (row.kind) {
    // ── Conversation content ────────────────────────────────────────────
    // A user row may carry an attachment-kind list: media that was
    // sent to the model but only ever lived in the provider message. Each
    // kind becomes an attachment part (no bytes) after the text.
    case 'user':
      return row.text.full
        ? [
            {
              kind: 'user-message',
              parts: [
                { type: 'text', text: row.text.full },
                ...row.attachments.map((attachmentType) => ({
                  type: 'attachment' as const,
                  attachmentType,
                })),
              ],
            },
          ]
        : [];
    case 'assistant':
      return [{ kind: 'assistant-text', text: row.text.full }];
    case 'thinking':
      return [{ kind: 'thinking', text: row.text.full }];
    case 'tool':
      return [
        {
          kind: 'tool-call',
          name: row.log.toolName ?? 'unknown',
          input: row.log.input ?? {},
        },
        ...(row.cutByRunEnd === true
          ? [{ kind: 'tool-result' as const, text: CUT_BY_RUN_END_NOTE }]
          : toolResultNodes(row.log)),
      ];
    case 'webSearch':
      return row.query ? [{ kind: 'web-search', query: row.query }] : [];
    // ── Deliberately skipped: not conversation content ──────────────────
    // Run diagnostics and status rows, not conversation content.
    case 'error':
    case 'contextManagement':
    case 'progressStatus':
    case 'compactionActivity':
    case 'log':
      return [];
    default:
      return absurd(row);
  }
}

/**
 * Read a completed run's conversation from the canonical transcript projection
 * as the typed nodes every conversation view (chat export, the ExecutionsTool
 * endpoint, the CLI history views) renders. Empty when the transcript holds no
 * conversation.
 */
export const readCompletedRunConversation = Effect.fn(
  'readCompletedRunConversation',
)(function* (
  runId: RunId,
): Effect.fn.Return<ExportNode[], DatabaseReadFailed, SessionLog> {
  // The transcript is built cold from the run's committed rows by the same
  // reducer the session view runs; empty when the run never existed or was
  // removed.
  const transcript = buildRunTranscript(
    yield* (yield* SessionLog).display(runId),
  );
  return transcript.rows.flatMap(conversationNodesForRow);
});

/** The last nonempty assistant message as a person reads it. Each response
 *  fills its own text rows. A cold read has no live streams, so only the
 *  candidate and the run's opening are needed to render those rows. */
export const readLatestReply = Effect.fn('readLatestReply')(function* (
  runId: RunId,
) {
  const log = yield* SessionLog;
  const start = (yield* log.facts(runId))?.start;
  if (!start) return null;
  let through: number | undefined;
  for (;;) {
    const row = yield* log.last(runId, 'reply', through);
    if (!row) return null;
    const { rows } = buildRunTranscript([start, row]);
    for (const node of rows.flatMap(conversationNodesForRow).toReversed()) {
      const { role, content } = formatConversationMessage(node, {
        markToolCalls: false,
      });
      if (role === 'assistant' && content) return content;
    }
    through = row.seq - 1;
  }
});
