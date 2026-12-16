/**
 * Plain-text rendering of a completed run's conversation nodes
 * (`readCompletedRunConversation` in `completedRunArchive.ts`).
 *
 * Used by:
 *  - `ExecutionsTool`'s `/executions/{id}/conversation` endpoint
 *    (`formatConversation`, below)
 *  - a host's history and resume previews
 *
 * Callers keep their own output composition (XML-ish `<message>` blocks for
 * the tools endpoint; a structured preview/transcript shape plus whole-message
 * truncation for the CLI). Node rendering and truncation are shared here.
 * Pure: the caller owns storage access and paging.
 */
import { absurd } from 'effect';
import type { ExportNode } from '@shared/schemas';
import type { ConversationExcerpt } from '@shared/session/storeReads';
import { headExcerpt } from '@utils/text/appendTail';
import { formatResultCount } from '@utils/text/stringUtils';

const HIDDEN_PROVIDER_REASONING_MARKER = '[provider reasoning hidden]';

/** The `/executions/{id}/conversation` endpoint's cut of user and assistant
 *  text, and of tool-call, tool-result and thinking text. */
const PAGE_TEXT_LIMIT = 500;
const PAGE_TOOL_BLOCK_LIMIT = 100;
const PREVIEW_MESSAGE_LIMIT = 3;
const PREVIEW_TEXT_LIMIT = 4000;

/**
 * Whom the text is for. The model paging a run through the executions
 * endpoint reads tool inputs and reasoning, cut to the page's limits; a
 * person reading a host's history reads every text whole, provider
 * reasoning hidden, and a tool call at most by its name.
 */
type Reader =
  | { readonly kind: 'model' }
  | { readonly kind: 'person'; readonly markToolCalls: boolean };

/** `JSON.stringify` returns `undefined` for undefined/symbol/function values; fall back to `''` so truncation never sees a non-string. */
export function stringifyConversationValue(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    // A value JSON cannot hold (a cycle, a BigInt) shows in its string form.
    return String(value);
  }
}

function toolUseMarker(name: string, input: unknown, reader: Reader): string {
  if (reader.kind === 'person')
    return reader.markToolCalls ? `[tool_use: ${name}]` : '';
  const inputJson = headExcerpt(
    typeof input === 'string' ? input : stringifyConversationValue(input),
    PAGE_TOOL_BLOCK_LIMIT,
  );
  return `[tool_use: ${name}(${inputJson})]`;
}

function formatNodeContent(node: ExportNode, reader: Reader): string {
  const forModel = reader.kind === 'model';
  const text = (raw: string) =>
    forModel ? headExcerpt(raw, PAGE_TEXT_LIMIT) : raw;
  const block = (raw: string) =>
    forModel ? headExcerpt(raw, PAGE_TOOL_BLOCK_LIMIT) : raw;
  switch (node.kind) {
    case 'user-message':
      return node.parts
        .map((part) =>
          part.type === 'text'
            ? text(part.text)
            : `[${part.attachmentType} attachment]`,
        )
        .join('\n');
    case 'assistant-text':
      return text(node.text);
    case 'thinking':
      return forModel
        ? `[thinking: ${block(node.text)}]`
        : HIDDEN_PROVIDER_REASONING_MARKER;
    case 'tool-call':
      return toolUseMarker(node.name, node.input, reader);
    case 'tool-result':
      return `[tool_result: ${block(node.text)}]`;
    case 'web-search':
      return toolUseMarker('web_search', { query: node.query }, reader);
    default:
      return absurd(node);
  }
}

/** Tool results answer the assistant's call, so they keep the user role. */
const NODE_ROLE = {
  'user-message': 'user',
  'assistant-text': 'assistant',
  thinking: 'assistant',
  'tool-call': 'assistant',
  'tool-result': 'user',
  'web-search': 'assistant',
} as const satisfies Record<ExportNode['kind'], 'user' | 'assistant'>;

function formatMessage(
  node: ExportNode,
  reader: Reader,
): { role: 'user' | 'assistant'; content: string } {
  return {
    role: NODE_ROLE[node.kind],
    content: formatNodeContent(node, reader).trim(),
  };
}

/**
 * Render one conversation node as the role and text a person reading a
 * host's history sees: every text whole, provider reasoning hidden, tool
 * results shown, and a tool call by its name when `markToolCalls`, else as
 * nothing.
 */
export function formatConversationMessage(
  node: ExportNode,
  options: { readonly markToolCalls: boolean },
): { role: 'user' | 'assistant'; content: string } {
  return formatMessage(node, { kind: 'person', ...options });
}

/** The most recent answer, or the last few readable messages when there
 *  is no answer. A hidden reasoning marker is never a reply. Keep the
 *  original count and positions, even for nodes the preview skips. */
export function previewConversation(
  conversation: readonly ExportNode[],
): ConversationExcerpt | null {
  const messageCount = conversation.length;
  const messages: ConversationExcerpt['messages'][number][] = [];
  for (let i = messageCount - 1; i >= 0; i--) {
    const node = conversation[i];
    if (
      node.kind === 'thinking' ||
      (messages.length === PREVIEW_MESSAGE_LIMIT &&
        node.kind !== 'assistant-text')
    )
      continue;
    const { role, content } = formatConversationMessage(node, {
      markToolCalls: false,
    });
    if (!content) continue;
    const shown = headExcerpt(content, PREVIEW_TEXT_LIMIT);
    const message = {
      index: i + 1,
      role,
      content: shown,
      truncated: shown !== content,
    };
    if (role === 'assistant') return { messageCount, messages: [message] };
    messages.unshift(message);
  }
  return messages.length ? { messageCount, messages } : null;
}

/**
 * Render one page of a stored conversation as numbered <message> blocks:
 * up to `limit` messages from the zero-based `offset`, under the archive's
 * size, the interval returned and the offset of the next page.
 */
export function formatConversation(
  conversation: readonly ExportNode[],
  offset: number,
  limit: number,
): string {
  const start = Math.min(offset, conversation.length);
  const page = conversation.slice(start, start + limit);
  const end = start + page.length;
  const messages = page.map((msg, i) => {
    const { role, content } = formatMessage(msg, { kind: 'model' });
    return `<message index="${start + i + 1}" role="${role}">\n${content}\n</message>`;
  });

  return [
    `Conversation (${formatResultCount(conversation.length, 'message')}):`,
    `Returned message interval: [${start}, ${end})`,
    `Next offset: ${end < conversation.length ? end : 'none'}`,
    '',
    messages.join('\n\n'),
  ].join('\n');
}
