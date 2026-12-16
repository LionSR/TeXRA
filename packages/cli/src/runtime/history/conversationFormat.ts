import { Effect } from 'effect';
import type { RunRecords } from '@texra-ai/worldline';
import { formatResultCount, type RunId } from '@texra-ai/worldline/schemas';
import { formatConversationMessage } from '@texra-ai/worldline/host';

import type { CliHistoryConversation } from '../history';

/** Only the full transcript needs all the nodes and marks tool calls. */
export const historyConversation = Effect.fn('cli.historyConversation')(
  function* (
    records: RunRecords,
    id: RunId,
    scope: CliHistoryConversation['scope'],
  ) {
    if (scope === 'preview') {
      const preview = yield* records.readConversationPreview(id);
      return preview && { scope, ...preview };
    }
    const conversation = yield* records.readConversation(id);
    const messages: CliHistoryConversation['messages'][number][] = [];
    for (const [i, node] of conversation.entries()) {
      const { role, content } = formatConversationMessage(node);
      if (content)
        messages.push({ index: i + 1, role, content, truncated: false });
    }
    return messages.length
      ? { scope, messageCount: conversation.length, messages }
      : null;
  },
);

export function formatConversation(
  conversation: CliHistoryConversation,
): string {
  const { messages, messageCount } = conversation;
  let shown: string;
  if (conversation.scope === 'transcript') {
    shown =
      messages.length === messageCount
        ? 'all messages'
        : formatResultCount(messages.length, 'non-empty message');
  } else {
    shown =
      messages.length === 1
        ? `${messages[0]?.role ?? 'message'} message ${messages[0]?.index ?? '?'}`
        : `${messages.length} recent messages`;
  }
  const lines = [
    `Conversation (${formatResultCount(messageCount, 'message')}; showing ${shown}):`,
  ];
  for (const message of messages) {
    lines.push('', `[${message.role} #${message.index}]`, message.content);
  }
  return lines.join('\n');
}
