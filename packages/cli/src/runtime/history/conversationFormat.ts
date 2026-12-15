import {
  formatResultCount,
  headExcerpt,
  type ExportNode,
} from '@texra-ai/worldline/schemas';
import { formatConversationMessage } from '@texra-ai/worldline/host';

import type {
  CliHistoryConversation,
  CliHistoryConversationMessage,
} from '../history';

const CONVERSATION_PREVIEW_MESSAGE_LIMIT = 3;
const CONVERSATION_PREVIEW_CONTENT_LIMIT = 4000;

type ConversationScope = CliHistoryConversation['scope'];

/** The run's conversation as `scope` shows it: every non-empty message
 *  (`transcript`), or only the latest assistant reply, else the last few
 *  messages (`preview`). Null when nothing in it has text. */
export function historyConversation(
  conversation: readonly ExportNode[],
  scope: ConversationScope,
): CliHistoryConversation | null {
  const messages: CliHistoryConversationMessage[] = [];
  if (scope === 'transcript') {
    for (const [i, node] of conversation.entries()) {
      const message = toConversationPreviewMessage(node, i + 1, scope);
      if (message.content.trim()) messages.push(message);
    }
  } else {
    // Search from the end. Only a conversation with no assistant text
    // needs the fallback of its last few non-empty messages.
    for (let i = conversation.length - 1; i >= 0; i--) {
      const node = conversation[i];
      if (!node) continue;
      const message = toConversationPreviewMessage(node, i + 1, scope);
      if (!message.content.trim()) continue;
      if (message.role === 'assistant')
        return {
          scope,
          messageCount: conversation.length,
          messages: [message],
        };
      if (messages.length < CONVERSATION_PREVIEW_MESSAGE_LIMIT)
        messages.unshift(message);
    }
  }
  return messages.length
    ? { scope, messageCount: conversation.length, messages }
    : null;
}

function toConversationPreviewMessage(
  message: ExportNode,
  index: number,
  scope: ConversationScope,
): CliHistoryConversationMessage {
  // Only the full transcript marks tool calls.
  const { role, content } = formatConversationMessage(message, {
    markToolCalls: scope === 'transcript',
  });
  // Only the preview caps each message's length.
  const shown =
    scope === 'preview'
      ? headExcerpt(content, CONVERSATION_PREVIEW_CONTENT_LIMIT)
      : content;
  return { index, role, content: shown, truncated: shown !== content };
}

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
