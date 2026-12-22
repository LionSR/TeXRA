/**
 * Plain-text rendering of a completed run's conversation nodes
 * in the order of the stored transcript.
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
import { absurd, Struct } from 'effect';
import type { AgentConfig, ExportNode, MessageSender } from '@shared/schemas';
import type { ConversationPage } from '@shared/session/database';
import { escapeText } from '@shared/utils/xmlEscape';
import { headExcerpt } from '@utils/text/appendTail';
import { formatResultCount } from '@utils/text/stringUtils';

const HIDDEN_PROVIDER_REASONING_MARKER = '[provider reasoning hidden]';

/** The `/executions/{id}/conversation` endpoint's cut of user and assistant
 *  text, and of tool-call, tool-result and thinking text. */
const PAGE_TEXT_LIMIT = 500;
const PAGE_TOOL_BLOCK_LIMIT = 100;
export const PREVIEW_MESSAGE_LIMIT = 3;
export const PREVIEW_TEXT_LIMIT = 4000;

/**
 * Whom the text is for. The model paging a run through the executions
 * endpoint reads tool inputs and reasoning, cut to the page's limits; a
 * person reading a host's history reads every text whole, provider
 * reasoning hidden, and a tool call by its name.
 */
type Reader = 'model' | 'person';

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
  if (reader === 'person') return `[tool_use: ${name}]`;
  const inputJson = headExcerpt(
    typeof input === 'string' ? input : stringifyConversationValue(input),
    PAGE_TOOL_BLOCK_LIMIT,
  );
  return `[tool_use: ${name}(${inputJson})]`;
}

/** Public address of an external message, shared by live and recalled turns. */
export const messageAddress = (
  source: NonNullable<AgentConfig['messageSource']>,
) => Struct.pick(source, ['service', 'place', 'workspace', 'url']);

/** Present provenance to the model without changing the text the user
 * wrote, copied, or submitted to a hook. */
export function withMessageSource(
  text: string,
  source: AgentConfig['messageSource'] | MessageSender,
): string {
  if (!source) return text;
  const address = 'kind' in source ? source : messageAddress(source);
  const context = 'context' in source && source.context;
  return [
    `<message-source>${escapeText(JSON.stringify(address))}</message-source>`,
    ...(context
      ? [`<quoted-history>${escapeText(context)}</quoted-history>`]
      : []),
    text,
  ].join('\n');
}

function formatNodeContent(node: ExportNode, reader: Reader): string {
  const forModel = reader === 'model';
  const text = (raw: string) =>
    forModel ? headExcerpt(raw, PAGE_TEXT_LIMIT) : raw;
  const block = (raw: string) =>
    forModel ? headExcerpt(raw, PAGE_TOOL_BLOCK_LIMIT) : raw;
  switch (node.kind) {
    case 'user-message': {
      const content = node.parts
        .map((part) =>
          part.type === 'text'
            ? text(part.text)
            : `[${part.attachmentType} attachment]`,
        )
        .join('\n');
      return forModel ? withMessageSource(content, node.from) : content;
    }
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
 * Show a message as it appears in the host's history. A tool call shows its
 * name and a result shows its text. Provider reasoning stays hidden.
 */
export function formatConversationMessage(node: ExportNode): {
  role: 'user' | 'assistant';
  content: string;
} {
  return formatMessage(node, 'person');
}

/** Shorten the text before sending it to the reader. */
export function messageExcerpt(node: ExportNode, characters: number) {
  const { role, content } = formatConversationMessage(node);
  const shown = headExcerpt(content, characters);
  return { role, content: shown, truncated: shown !== content };
}

/** Number a selected page and report its interval and continuation offset. */
export function formatConversation({
  count,
  offset: start,
  messages: page,
}: ConversationPage): string {
  const end = start + page.length;
  const messages = page.map((msg, i) => {
    const { role, content } = formatMessage(msg, 'model');
    return `<message index="${start + i + 1}" role="${role}">\n${content}\n</message>`;
  });

  return [
    `Conversation (${formatResultCount(count, 'message')}):`,
    `Returned message interval: [${start}, ${end})`,
    `Next offset: ${end < count ? end : 'none'}`,
    '',
    messages.join('\n\n'),
  ].join('\n');
}
