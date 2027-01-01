/**
 * The page that stands in the conversation's place: an answer of the run that
 * is one live page and nothing else, drawn as it is written. It stays while
 * the run works on, until another page takes its place or a turn ends on an
 * answer in words. All of it is read from the rows.
 */
import type { TranscriptView } from '@texra-ai/worldline/schemas';
import type { StreamingTextRow } from '@texra-ai/worldline/transcript';
import { LIVE_VIEW_FENCE } from '@ui/markdown/katexHtmlProcessor';
import { renderAnswerHtml } from './formatters/markdownRenderer';

/** A live view's own properties, and the row that holds the page. */
export interface WindowPage {
  readonly rowId: string;
  readonly source: string;
  readonly path: string;
  readonly alt: string;
  readonly arriving: boolean;
}

const OPENING = new RegExp(`^\\s*\`\`\`${LIVE_VIEW_FENCE}[^\\S\\n]*\\n`);
const CLOSING = /\n```[^\S\n]*(?:\n|$)/;

/** The row of the page, if the run's newest answer can be one. */
export function pageRow(
  rows: TranscriptView['rows'],
  working: boolean,
): StreamingTextRow | undefined {
  // Whether the row being read could be the last of a turn: a message can
  // reach a run between two of its steps, so text that a call or a thought
  // follows ended none.
  let ends = !working;
  for (const row of rows.toReversed()) {
    switch (row.kind) {
      case 'user':
        ends = true;
        break;
      case 'assistant': {
        const { full } = row.text;
        if (OPENING.test(full) || (!row.streaming && /^\s*!\[/.test(full)))
          return row;
        if (ends && !row.streaming) return undefined;
        break;
      }
      case 'thinking':
      case 'tool':
      case 'webSearch':
      case 'error':
        ends = false;
        break;
      default:
        break;
    }
  }
  return undefined;
}

/** The page `row` consists of, if it is nothing but one. */
export function windowPage(
  row: StreamingTextRow | undefined,
): WindowPage | undefined {
  if (row === undefined) return undefined;
  const { full } = row.text;
  if (row.streaming) {
    const [source = '', after = ''] = full.replace(OPENING, '').split(CLOSING);
    if (after.trim() !== '') return undefined;
    return {
      rowId: row.id,
      source,
      path: '',
      alt: '',
      arriving: true,
    };
  }
  const drawn = document.createElement('template');
  drawn.innerHTML = renderAnswerHtml(full.trim());
  const { content } = drawn;
  const [view, second] = content.querySelectorAll('live-view');
  if (!view || second || content.textContent.trim() !== '') return undefined;
  // Beside it only its own paragraph, when it is named as a file.
  if (content.querySelector(':not(live-view, p:has(> live-view))'))
    return undefined;
  const attribute = (name: string) => view.getAttribute(name) ?? '';
  return {
    rowId: row.id,
    source: attribute('source'),
    path: attribute('path'),
    alt: attribute('alt'),
    arriving: false,
  };
}
