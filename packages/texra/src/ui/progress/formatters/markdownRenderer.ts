/**
 * Markdown rendering for the progress view.
 *
 * Caches the shared KaTeX-enabled processor, with live pages and without.
 */

import { createKatexHtmlProcessor } from '@ui/markdown/katexHtmlProcessor';
// The element the processor writes for a picture named by a path.
import '@ui/progress/components/ProjectImage';

let cachedProcess: ((content: string) => string) | null = null;
let cachedAnswerProcess: ((content: string) => string) | null = null;

/** Render markdown (with KaTeX math) to HTML, protecting LaTeX references. */
export function renderMarkdownHtml(content: string): string {
  cachedProcess ??= createKatexHtmlProcessor();
  return cachedProcess(content);
}

/** Render an answer the assistant finished, whose web pages are drawn. */
export function renderAnswerHtml(content: string): string {
  cachedAnswerProcess ??= createKatexHtmlProcessor({ livePages: true });
  return cachedAnswerProcess(content);
}
