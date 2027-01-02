/**
 * Formatter for the two streaming-text rows: the model's answer, which is
 * its text alone, and its thinking, a one-line row that opens.
 * Uses Lit templates with unsafeHTML for markdown content rendering.
 */

// Third-party imports - Lit utilities
import { html, nothing, type TemplateResult } from 'lit';
import { Directive, directive } from 'lit/directive.js';
import { guard } from 'lit/directives/guard.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

// Local imports - shared transcript model
import { RESPONSE_CUT_NOTE } from '@ui/copy/responseCut';

// Local imports - formatter helpers
import { messageTimestamp } from '../timestampUtils';
import {
  renderAnswerHtml,
  renderMarkdownBlocks,
  renderMarkdownHtml,
} from '../markdownRenderer';
import { buildDetailsCard, buildDetailsSummary } from '../htmlBuilders';
import type { DisplayRow } from '../../turnLayout';
import type { StreamingTextRow } from '@texra-ai/worldline/transcript';

/** Group short lines so even a long listing needs few elements. */
const MIN_STREAM_BLOCK_CHARS = 2048;

// Assigning Text.data drops a selection even when the new text only
// appends to it. Keep the existing characters in the same DOM range.
const liveBlock = directive(
  class extends Directive {
    private readonly text = document.createTextNode('');

    render(value: string) {
      const { data } = this.text;
      if (value !== data) {
        if (value.startsWith(data))
          this.text.appendData(value.slice(data.length));
        else {
          // Closing a bold heading can rewrite the last line. Leave a
          // selection in earlier text untouched.
          let start = 0;
          while (start < data.length && data[start] === value[start]) start++;
          this.text.replaceData(start, data.length - start, value.slice(start));
        }
      }
      return this.text;
    }
  },
);

/** What differs between the two streaming-text rows' content. */
const CONTENT = {
  thinking: {
    copyTitle: 'Copy thinking',
    className: 'banner-content--thinking',
  },
  assistant: {
    copyTitle: 'Copy model output',
    className: 'banner-content--model',
  },
} as const satisfies Record<StreamingTextRow['kind'], object>;

/** A thought or a model response. */
export function formatBannerContentTemplate(
  row: StreamingTextRow & DisplayRow,
): TemplateResult {
  const { timestamp, level, kind } = row;
  // The projector leaves no streaming row whose text paints nothing.
  const trimmedContent = row.text.full.trim();

  const config = CONTENT[kind];
  const isRunning = row.streaming;
  // An answer also carries its entry's level class.
  const contentClass =
    kind === 'assistant'
      ? `${config.className} message-${level}`
      : config.className;
  const contentTemplate = () => {
    // A later line can change earlier Markdown. Parse the whole reply once it ends.
    if (!isRunning) {
      const render =
        kind === 'assistant' ? renderAnswerHtml : renderMarkdownHtml;
      // prettier-ignore
      return html`<div class="banner-content markdown-content log-entry-content ${contentClass}">${unsafeHTML(render(trimmedContent))}</div>`;
    }

    if (kind === 'thinking') {
      // A blank line can still be inside a fenced block or display math.
      // Reuse the completed thoughts and parse the growing one as a unit,
      // replacing only the elements of the blocks that changed.
      const prior = row.priorThoughts?.text ?? '';
      const current = (row.priorThoughts?.last ?? row).text.full.trim();
      return html`<div
        class="banner-content ${contentClass} live-thought"
        aria-busy="true"
      >
        <div class="markdown-content">
          ${guard([prior], () => (prior ? unsafeHTML(renderMarkdownHtml(prior)) : nothing))}
          ${guard([current], () => renderMarkdownBlocks(current).map((block) => unsafeHTML(block)))}
        </div>
      </div>`;
    }
    // Stream answers as plain text until their final Markdown arrives.
    const blocks: TemplateResult[] = [];
    let start = 0;
    while (start < trimmedContent.length) {
      const newline = trimmedContent.indexOf(
        '\n',
        start + MIN_STREAM_BLOCK_CHARS,
      );
      const end = newline < 0 ? trimmedContent.length : newline + 1;
      const text = trimmedContent.slice(start, end);
      blocks.push(html`<span>${liveBlock(text)}</span>`);
      start = end;
    }
    // prettier-ignore
    return html`<div class="banner-content banner-content--streaming log-entry-content ${contentClass}" aria-busy="true">${blocks}</div>`;
  };

  if (kind === 'assistant') {
    // An answer its model ended early says so under its text.
    const cutNote =
      row.cut === undefined
        ? nothing
        : html`<div class="log-line">
            <span class="message-warn">${RESPONSE_CUT_NOTE[row.cut]}</span>
          </div>`;
    // An answer is its text alone: no author line and no frame. Copy and
    // the time sit under it once it has finished, shown on hover.
    // prettier-ignore
    const meta = isRunning ? nothing : html`<div class="message-meta"><copy-button .text=${trimmedContent} .label=${config.copyTitle}></copy-button>${messageTimestamp(timestamp)}</div>`;
    return html`<div class="assistant-message">
      ${contentTemplate()}${cutNote}${meta}
    </div>`;
  }

  // Thinking opens while it streams in, so the block is visibly live, and
  // closes to its one line once finished.
  return buildDetailsCard({
    summary: buildDetailsSummary({
      iconName: 'lightbulb',
      label: 'Thinking',
      copyButton: { title: config.copyTitle, content: trimmedContent },
    }),
    body: contentTemplate,
    open: isRunning,
    classes: { 'activity-row': true },
  });
}
