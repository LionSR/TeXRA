/**
 * Markdown rendering for the progress view.
 *
 * Caches the shared KaTeX-enabled processor, with live pages and without.
 */

import { createKatexHtmlProcessor } from '@ui/markdown/katexHtmlProcessor';
// The element the processor writes for a picture named by a path.
import '@ui/progress/components/ProjectImage';

type HtmlProcessor = ReturnType<typeof createKatexHtmlProcessor>;

let cachedProcessor: HtmlProcessor | null = null;
let cachedAnswerProcessor: HtmlProcessor | null = null;

/** Render markdown (with KaTeX math) to HTML, protecting LaTeX references. */
export function renderMarkdownHtml(content: string): string {
  cachedProcessor ??= createKatexHtmlProcessor();
  return cachedProcessor.html(content);
}

/** Render a text still streaming in as the HTML of each top-level block. */
export function renderMarkdownBlocks(content: string): readonly string[] {
  cachedProcessor ??= createKatexHtmlProcessor();
  return cachedProcessor.blocks(content);
}

/** Render an answer the assistant finished, whose web pages are drawn. */
export function renderAnswerHtml(content: string): string {
  cachedAnswerProcessor ??= createKatexHtmlProcessor({ livePages: true });
  return cachedAnswerProcessor.html(content);
}
