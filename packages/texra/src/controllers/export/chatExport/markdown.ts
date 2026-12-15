/**
 * A run's conversation as a Markdown document: what the progress view's
 * Markdown export writes and `texra history show --export md` prints. The
 * formatter is host-neutral: reading the run and writing the file belong to
 * the caller.
 */

import {
  fencedBlock,
  type AgentConfig,
  type ExportNode,
  type MediaAttachmentKind,
} from '@texra-ai/worldline/schemas';

/** The fields of the run's config an export's header shows. */
type ExportConfig = Pick<
  AgentConfig,
  | 'label'
  | 'model'
  | 'instruction'
  | 'inputFiles'
  | 'mediaFiles'
  | 'contextFiles'
>;

/**
 * A run's export input: its setup and its conversation's nodes, the
 * harness's format-agnostic `ExportNode`, projected from transcript rows by
 * `readCompletedRunConversation` (the HTML export assembles the trace
 * instead).
 */
export interface ChatExportInput {
  /** When the run started, in epoch milliseconds. */
  readonly timestamp: number;
  /** The run's description, null when it has none. */
  readonly description: string | null;
  readonly config: ExportConfig;
  readonly nodes: readonly ExportNode[];
}

/** What stands in for a media attachment of a user message. */
const ATTACHMENT_LABELS = {
  image: 'Image attachment',
  document: 'Document attachment',
} as const satisfies Record<MediaAttachmentKind, string>;

/** The document's title and the run's setup: its date, agent, model and
 *  summary, its instruction and its files. */
function header({ timestamp, description, config }: ChatExportInput): string {
  const fields = [
    ['Date', new Date(timestamp).toLocaleString()],
    ['Agent', config.label],
    ['Model', config.model],
    ['Summary', description],
  ] as const;
  const instruction = config.instruction.trim();
  const files = (
    [
      ['Input files', config.inputFiles],
      ['Media files', config.mediaFiles],
      ['Context files', config.contextFiles],
    ] as const
  )
    .filter(([, values]) => values.length > 0)
    .map(([label, values]) => `- ${label}: \`${values.join(', ')}\``);
  return [
    '# TeXRA Chat Export',
    '',
    fields
      .filter(([, value]) => value)
      .map(([label, value]) => `**${label}:** ${value}  `)
      .join('\n'),
    '',
    instruction ? `**Instruction:** ${instruction}\n` : '',
    files.length > 0 ? ['**Files:**', ...files, ''].join('\n') : '',
    '---',
    '',
    '## Conversation',
    '',
  ].join('\n');
}

/** One node of the conversation; the model's thinking is left out. */
function renderNode(node: ExportNode): string {
  switch (node.kind) {
    case 'user-message': {
      const body = node.parts
        .map((part) =>
          part.type === 'text'
            ? part.text
            : `*[${ATTACHMENT_LABELS[part.attachmentType]}]*`,
        )
        .join('\n\n');
      return `### User\n\n${body}\n`;
    }
    case 'assistant-text':
      return `### Assistant\n\n${node.text}\n`;
    case 'thinking':
      return '';
    case 'tool-call':
      return `#### Tool: \`${node.name}\`\n\n${fencedBlock(JSON.stringify(node.input, null, 2), 'json')}\n`;
    case 'tool-result':
      return `#### Tool Result\n\n${fencedBlock(node.text)}\n`;
    case 'web-search':
      return `#### Web Search\n\n**Query:** ${node.query}\n`;
  }
}

/** Render a conversation as a Markdown document. */
export function formatChatAsMarkdown(input: ChatExportInput): string {
  return [header(input), ...input.nodes.map(renderNode)]
    .filter(Boolean)
    .join('\n');
}
