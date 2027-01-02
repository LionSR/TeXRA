/**
 * Markdown rendering for the progress view.
 *
 * Caches the shared KaTeX-enabled processor, with live pages and without.
 */

import { createKatexHtmlProcessor } from '@ui/markdown/katexHtmlProcessor';
// The element the processor writes for a picture named by a path.
import '@ui/progress/components/ProjectImage';

type HtmlProcessor = ReturnType<typeof createKatexHtmlProcessor>;

let cachedProcess: HtmlProcessor | null = null;
let cachedAnswerProcess: HtmlProcessor | null = null;

/** Render markdown (with KaTeX math) to HTML, protecting LaTeX references.
 *  `growing` is a text still streaming in, whose HTML is not kept. */
export function renderMarkdownHtml(content: string, growing = false): string {
  cachedProcess ??= createKatexHtmlProcessor();
  return cachedProcess(content, growing);
}

/** Render an answer the assistant finished, whose web pages are drawn. */
export function renderAnswerHtml(content: string): string {
  cachedAnswerProcess ??= createKatexHtmlProcessor({ livePages: true });
  return cachedAnswerProcess(content);
}
