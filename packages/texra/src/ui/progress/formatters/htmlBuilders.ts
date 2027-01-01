/**
 * Lit template utilities for progress view formatters.
 * These functions create reusable Lit templates from normalized data.
 */

// Third-party imports
import {
  formatResultCount,
  type LineChanges,
  type RunId,
  toErrorMessage,
  truncateWithEllipsis,
} from '@texra-ai/worldline/schemas';
import { html, noChange, nothing, type TemplateResult } from 'lit';
import { AsyncDirective, directive } from 'lit/async-directive.js';
import { classMap, type ClassInfo } from 'lit/directives/class-map.js';
import { guard } from 'lit/directives/guard.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';
import { diffWordsWithSpace } from 'diff';
import { Duration } from 'effect';

import { highlightSpans } from '@ui/highlighting/highlightCode';
import type { IconName } from '@ui/wa/iconNames';

// Local imports - shared utilities
import { formatLineRange } from '@ui/copy/format';
import { isOwnDetailsToggle } from '@ui/litControllers/detailsToggle';
import { renderNotice } from '@ui/wa/notice';
import { waSpinner } from '@ui/wa/spinner';
import { renderStatusBadge } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Side-effect imports - register the elements drawn below
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@ui/wa/CopyButton';
import { getComposedPathElement } from '@ui/progress/components/composedPath';
import { SessionUiEvents } from '@ui/progress/uiEvents';

// Threshold constants for diff detection heuristics
const DIFF_DETECTION_LINE_LIMIT = 20;
const DIFF_MARKER_THRESHOLD = 2;

/**
 * Upper bound on the inline word diff, which runs synchronously inside Lit's
 * render on the webview's main thread over LLM-authored edit text.
 *
 * Deliberately far below `unifiedDiff`'s 5s Node-side bound rather than shared
 * with it: this budget is the frame the user is waiting on, so the two are
 * different policies for different threads, not one value written twice.
 */
const INLINE_DIFF_TIMEOUT_MS = 250;

/** A formatter can fail both when a row arrives and when Lit paints it. */
export function formatRenderError(
  label: string,
  cause: unknown,
): TemplateResult {
  console.error(`Error rendering ${label}:`, cause);
  return renderNotice({
    tone: 'warning',
    body: `Failed to render ${label}: ${toErrorMessage(cause)}`,
  });
}

/** Build a tool-use section template. Empty label omits the label element. */
export function buildToolUseSection(
  label: string,
  content: TemplateResult | typeof nothing,
): TemplateResult {
  // prettier-ignore
  return html`<div class="tool-use-section">${label ? html`<span class="tool-use-sublabel">${label}</span>` : nothing}${content}</div>`;
}

// Diff line prefix patterns (longer prefixes first for correct matching)
const DIFF_LINE_PATTERNS = [
  { prefix: '@@', className: 'diff-hunk' },
  { prefix: '+++', className: null },
  { prefix: '---', className: null },
  { prefix: '+', className: 'diff-add' },
  { prefix: '-', className: 'diff-remove' },
] as const;

/** Get diff line class based on line content. */
function getDiffLineClass(line: string): string | null {
  for (const { prefix, className } of DIFF_LINE_PATTERNS) {
    if (line.startsWith(prefix)) return className;
  }
  return null;
}

/** Check if text appears to be diff output. */
function isDiffContent(text: string): boolean {
  const lines = text.split('\n', DIFF_DETECTION_LINE_LIMIT);
  // A file header or a hunk header as a unified diff writes them, with the
  // space: a bare `---` is a Markdown rule or a frontmatter fence.
  const diffMarkers = lines.filter(
    (line) =>
      line.startsWith('@@ ') ||
      line.startsWith('+++ ') ||
      line.startsWith('--- '),
  );
  return diffMarkers.length >= DIFF_MARKER_THRESHOLD;
}

/** Wrap text in a pre element with optional class and diff highlighting. */
export function wrapInPre(text: string, className = ''): TemplateResult {
  const content = !isDiffContent(text)
    ? text
    : text.split('\n').map((line, i, lines) => {
        const diffClass = getDiffLineClass(line);
        const suffix = i < lines.length - 1 ? '\n' : '';
        return diffClass
          ? html`<span class=${diffClass}>${line}</span>${suffix}`
          : html`${line}${suffix}`;
      });
  // prettier-ignore
  return html`<pre class=${ifDefined(className || undefined)}>${content}</pre>`;
}

/** A neutral filled badge for something a call does with images. */
export function buildImageBadge(label: string): TemplateResult {
  return renderStatusBadge({
    icon: waIcon('image'),
    label,
    appearance: 'badge',
  });
}

/** Options for building a details summary header. */
interface DetailsSummaryOptions {
  /** The icon shown when not running. */
  iconName: IconName;
  /** Show a spinner in place of the icon. */
  running?: boolean;
  label: string;
  labelClass?: string;
  /** The label's tooltip. */
  title?: string;
  /** What the label acts on (a path, a command), in the reading color
   *  beside the quieter label, cut to {@link SUMMARY_DETAIL_MAX_CHARS}. */
  detail?: string;
  copyButton?: {
    title: string;
    content: string;
  };
  /** Extra Lit template content rendered after the label (e.g. a live timer). */
  extraContent?: TemplateResult;
}

/** How much of a summary's detail its one line shows; the card's body has
 *  all of it. */
export const SUMMARY_DETAIL_MAX_CHARS = 120;

/** The summary-slot header of {@link buildDetailsCard}: icon, label, and
 *  optional extras. */
export function buildDetailsSummary(
  options: DetailsSummaryOptions,
): TemplateResult {
  const {
    iconName,
    running = false,
    label,
    labelClass = 'label',
    title,
    copyButton,
    extraContent,
  } = options;
  const detail =
    options.detail === undefined
      ? undefined
      : truncateWithEllipsis(options.detail, SUMMARY_DETAIL_MAX_CHARS);
  const iconTemplate = running
    ? waSpinner('icon')
    : waIcon(iconName, { className: 'icon' });
  const copyTemplate = copyButton
    ? html`<copy-button
        .text=${copyButton.content}
        .label=${copyButton.title}
      ></copy-button>`
    : nothing;
  const extraTemplate = extraContent ?? nothing;
  // prettier-ignore
  return html`<div slot="summary" class="details-summary">${iconTemplate} <span class=${labelClass} dir="auto" title=${ifDefined(title)}>${label}${detail ? html`${label ? ' ' : nothing}<span class="summary-detail">${detail}</span>` : nothing}</span>${extraTemplate}${copyTemplate}</div>`;
}

/** An unopened card needs only its summary. On first opening, paint its body
 *  before Web Awesome measures it for the animation. Keeping the same Lit
 *  part on later toggles preserves the terminal buffer and scroll position. */
class DetailsCard extends AsyncDirective {
  private revealed = false;

  render(
    summary: TemplateResult,
    body: () => TemplateResult,
    open: boolean,
    classes: ClassInfo,
  ): TemplateResult {
    const show = (event: Event) => {
      if (!this.isConnected || !isOwnDetailsToggle(event)) return;
      this.revealed = true;
      this.setValue(this.render(summary, body, open, classes));
    };
    const shown = this.revealed || open;
    // On completion the default changes to closed. Leave the live body
    // in place until the reader opens it to see the finished output.
    try {
      // prettier-ignore
      return html`<wa-details appearance="plain" icon-placement="start" class=${classMap(classes)} ?open=${open} @wa-show=${shown ? nothing : show}>${summary}${shown ? body() : noChange}</wa-details>`;
    } catch (cause) {
      return formatRenderError('details', cause);
    }
  }
}

const detailsCard = directive(DetailsCard);

/** Keep the directive inside the row's template. When Lit removes a keyed
 *  row it disconnects the template's children, including this disclosure. */
export function buildDetailsCard(opts: {
  summary: TemplateResult;
  body: () => TemplateResult;
  open?: boolean;
  classes?: ClassInfo;
}): TemplateResult {
  const classes = { 'banner-details': true, ...opts.classes };
  return html`${detailsCard(
    opts.summary,
    opts.body,
    opts.open ?? false,
    classes,
  )}`;
}

/** The activity row that has nothing to open: only its summary. */
export function buildActivityLine(summary: TemplateResult): TemplateResult {
  return html`<div class="activity-row activity-line">${summary}</div>`;
}

/** Matches the span `buildFileLinkSpan` draws. */
export const FILE_LINK = '.file-link';

/**
 * Build the clickable file-path span a view's delegated click handler turns
 * into an editor navigation (`openFileLink`). `content` is the visible
 * label and hovering shows the full path, the one hint a file path takes;
 * pass `startLine` to target a line within the file.
 */
export function buildFileLinkSpan(
  filePath: string,
  content: unknown,
  options: { startLine?: number; className?: string } = {},
): TemplateResult {
  const lineSuffix = formatLineRange(options.startLine, undefined);
  const accessibleName = `Open ${filePath}${lineSuffix}`;
  const classes = {
    'file-link': true,
    'clickable-link': true,
    [options.className ?? '']: options.className !== undefined,
  };
  // prettier-ignore
  return html`<span class=${classMap(classes)} title=${filePath} data-file=${filePath} data-file-line=${ifDefined(options.startLine)} role="button" tabindex="0" aria-label=${accessibleName} dir="auto">${content}</span>`;
}

/** Ask the host, from `view`, to open the file link a click or key event
 *  came through, at its line when it names one. `runId` is the task whose
 *  files the path is among. False when the event came through no file link. */
export function openFileLink(
  view: HTMLElement,
  event: Event,
  runId?: RunId,
): boolean {
  const link = getComposedPathElement(event, FILE_LINK, HTMLElement);
  const path = link?.dataset.file;
  if (!path) return false;
  const line = Number(link.dataset.fileLine);
  view.dispatchEvent(
    SessionUiEvents.host({
      kind: 'openFile',
      path,
      ...(Number.isInteger(line) && line > 0 && { line }),
      ...(runId && { runId }),
    }),
  );
  return true;
}

/** Build a file's `+3 -1` chip: the counts for the eye, the sentence for a
 *  screen reader. */
export function buildLineChangeStats(changes: LineChanges): TemplateResult {
  // prettier-ignore
  return html`<span class="file-stats"><span class="visually-hidden">${formatResultCount(changes.added, 'line')} added, ${formatResultCount(changes.removed, 'line')} removed</span><span class="added" aria-hidden="true">+${changes.added}</span><span class="removed" aria-hidden="true">-${changes.removed}</span></span>`;
}

// ============================================================================
// Syntax Highlighting
// ============================================================================

/** Build a code block with syntax highlighting and a copy button. */
export function buildCodeBlock(
  text: string,
  language: string,
  className: string,
): TemplateResult {
  const preClasses = { hljs: true, [className]: Boolean(className) };
  // A command keeps its source while each new line of output replaces the row.
  const code = guard([text, language], () => {
    if (language === 'plaintext') return text;
    const spans = highlightSpans(text, language);
    return spans === null ? text : unsafeHTML(spans);
  });
  // prettier-ignore
  const copyButton = html`<copy-button .text=${text} .label=${'Copy code'} .look=${'code'}></copy-button>`;
  // prettier-ignore
  const codeTemplate = html`<pre class=${classMap(preClasses)} dir="ltr"><code>${code}</code></pre>`;
  // prettier-ignore
  return html`<div class="code-block"><div class="code-block-copy">${copyButton}</div>${codeTemplate}</div>`;
}

// ============================================================================
// Edit Diff Display (Inline Word-Level Diff)
// ============================================================================

/**
 * Generate inline diff template showing changes between old and new text.
 *
 * Word-level rather than character-level: whole-word runs are what a reader
 * can scan, and they come from the same engine as every other diff in the
 * product. The webview highlights inline spans while the terminal renders
 * unified hunks — two correct paints of one payload for two media.
 *
 * Bounded because this runs inside Lit's render on the main thread: on
 * timeout jsdiff returns `undefined`, and the fallback paints the edit as a
 * whole replacement — "all of it changed" is true, if verbose, where an
 * unbounded run would freeze the panel instead.
 */
function generateInlineDiff(oldText: string, newText: string): TemplateResult {
  const parts = diffWordsWithSpace(oldText, newText, {
    timeout: INLINE_DIFF_TIMEOUT_MS,
  });

  if (!parts) {
    console.warn(
      `[progressView] Inline diff exceeded ${Duration.format(Duration.millis(INLINE_DIFF_TIMEOUT_MS))} ` +
        `(${oldText.length} → ${newText.length} chars); ` +
        `painting it as a whole replacement.`,
    );
    // prettier-ignore
    return html`<del class="diff-inline-del" dir="auto">${oldText}</del><ins class="diff-inline-add" dir="auto">${newText}</ins>`;
  }

  return html`${parts.map((part) => {
    if (part.removed) {
      return html`<del class="diff-inline-del" dir="auto">${part.value}</del>`;
    }
    if (part.added) {
      return html`<ins class="diff-inline-add" dir="auto">${part.value}</ins>`;
    }
    return part.value;
  })}`;
}

/** Build edit diff section showing old_string to new_string with inline highlighting. */
export function buildEditDiffSection(
  oldString: string,
  newString: string,
): TemplateResult {
  // Finishing the edit changes its status and file statistics.
  const diffContent = guard([oldString, newString], () => {
    try {
      return generateInlineDiff(oldString, newString);
    } catch (cause) {
      return formatRenderError('edit', cause);
    }
  });
  // prettier-ignore
  return html`<div class="edit-diff-container"><pre class="diff-inline-view" dir="auto">${diffContent}</pre></div>`;
}
