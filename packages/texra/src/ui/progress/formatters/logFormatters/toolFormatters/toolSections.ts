/**
 * The body of a tool card, from the structured sections and output
 * the shared tool row model selected.
 */

// Third-party imports
import { absurd } from 'effect';
import { html, nothing, type TemplateResult } from 'lit';

// Local imports - transcript and presentation
import { countLines, getBasename } from '@texra-ai/worldline/schemas';
import {
  buildToolUseSection,
  wrapInPre,
  buildCodeBlock,
  buildFileLinkSpan,
  buildEditDiffSection,
  buildImageBadge,
  buildLineChangeStats,
} from '@ui/progress/formatters/htmlBuilders';
import { formatLineRange } from '@ui/copy/format';
import { highlightLanguageForPath } from '@ui/highlighting/languageForPath';
import {
  TOOL_NO_OUTPUT,
  TOOL_STATUS,
  TOOL_USER_FEEDBACK_LABEL,
  toolExitLabel,
} from '@ui/copy/runStatus';
import { OPEN_DIFF } from '@ui/copy/toolEditPreview';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderStatusBadge } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import type {
  ToolFileGroupsSection,
  ToolFileListSection,
  ToolFileSection,
  ToolSection,
  ToolRowModel,
} from '@texra-ai/worldline/transcript';

// Side-effect imports - register the output elements
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@ui/progress/components/TerminalOutput';

/** Line count past which a text section becomes a fixed-height scroll box. */
const TEXT_SECTION_SCROLL_LINES = 20;

/**
 * Resolve the highlight language for a code section. `file` and `shell` are
 * the model's two deferred hints: the first means "whatever this file is",
 * the second a shell command, highlighted as bash.
 */
function codeLanguage(language: string, filePath: string): string {
  if (language === 'file') return highlightLanguageForPath(filePath);
  if (language === 'shell') return 'bash';
  return language;
}

/**
 * A code section carrying the call's own source — a shell command or a
 * script — wraps instead of scrolling sideways, so a long one-liner
 * stays readable inside the card.
 */
function isCommandInput(language: string): boolean {
  return language === 'shell' || language === 'javascript';
}

/** The one list shell the file and file-group sections share. */
function renderDetailList(label: string, items: unknown): TemplateResult {
  // prettier-ignore
  return buildToolUseSection(label, html`<ul class="detail-list">${items}</ul>`);
}

/**
 * The path of a file section. A workspace file is a link to the file (and
 * its line range); a run path is virtual, so it is shown, not linked.
 */
function renderFilePath(section: ToolFileSection): TemplateResult {
  switch (section.namespace) {
    case 'run':
      // prettier-ignore
      return html`<span class="memory-path">${waIcon('clock-rotate-left')} <bdi dir="auto">${section.path}</bdi></span>`;
    case 'workspace': {
      const { startLine, endLine } = section;
      const range = formatLineRange(startLine, endLine);
      const name = getBasename(section.path) || section.path;
      return buildFileLinkSpan(
        section.path,
        html`${waIcon('file')} <bdi dir="auto">${name}${range}</bdi>`,
        { startLine },
      );
    }
    default:
      return absurd(section.namespace);
  }
}

function renderFileGroupsSection(
  section: ToolFileGroupsSection,
): TemplateResult {
  // prettier-ignore
  const fileItems = html`${section.groups.flatMap((group) => group.files.map((file) => html`<li class="detail-item">${waIcon('file')} ${buildFileLinkSpan(file, html`<bdi dir="auto">${file}</bdi>`)} <span class="file-source">(<bdi dir="auto">${group.label}</bdi>)</span></li>`))}`;
  return renderDetailList(section.label, fileItems);
}

function renderFileListSection(section: ToolFileListSection): TemplateResult {
  // prettier-ignore
  const fileItems = html`${section.files.map((file) => {
    const diffStats = file.lineChanges
      ? html` ${buildLineChangeStats(file.lineChanges)}`
      : nothing;
    // prettier-ignore
    return html`<li class="detail-item">${waIcon('file')} ${buildFileLinkSpan(file.path, html`<bdi dir="auto">${file.path}</bdi>`)}${file.note ? html` <span class="file-source">(<bdi dir="auto">${file.note}</bdi>)</span>` : nothing}${diffStats}</li>`;
  })}`;
  return renderDetailList(section.label, fileItems);
}

/** Paint one tool section. `filePath` is the most recent file section's path,
 *  used to resolve the `file` language hint on a following code section. */
function renderToolSection(
  section: ToolSection,
  filePath: string,
): TemplateResult {
  switch (section.kind) {
    case 'text':
      // The model carries the untruncated text; this surface turns a long
      // one (an MCP `Result:`, a multi-paragraph instruction) into a scroll
      // box rather than letting it push the rest of the card off screen.
      return buildToolUseSection(
        section.label,
        wrapInPre(
          section.text.full,
          countLines(section.text.full) > TEXT_SECTION_SCROLL_LINES
            ? 'tool-output-full'
            : '',
        ),
      );
    case 'code': {
      const language = codeLanguage(section.language, filePath);
      const extraClass = isCommandInput(section.language)
        ? 'tool-command-input'
        : '';
      const text = section.text.full;
      return buildToolUseSection(
        section.label,
        language === 'plaintext'
          ? wrapInPre(text, extraClass)
          : buildCodeBlock(text, language, extraClass),
      );
    }
    case 'identifier': {
      // prettier-ignore
      const note = section.note ? html` <span class="file-source">(<bdi dir="auto">${section.note}</bdi>)</span>` : nothing;
      // prettier-ignore
      return buildToolUseSection(section.label, html`<code class="run-id" dir="ltr">${section.value}</code>${note}`);
    }
    case 'file':
      return buildToolUseSection(section.label, renderFilePath(section));
    case 'fileGroups':
      return renderFileGroupsSection(section);
    case 'fileList':
      return renderFileListSection(section);
    case 'diff':
      return buildToolUseSection(
        section.label,
        buildEditDiffSection(section.oldText, section.newText),
      );
    case 'badges':
      // prettier-ignore
      return buildToolUseSection(section.label, html`${section.badges.map(buildImageBadge)}`);
    case 'status': {
      const status = TOOL_STATUS[section.status];
      return buildToolUseSection(
        section.label,
        renderStatusBadge({
          tone: status.tone,
          label: status.word,
          appearance: 'badge',
        }),
      );
    }
    default:
      return absurd(section);
  }
}

/** The control that opens finished edits to `path` in the host's diff
 *  view: one edit's hunks, or those of each edit a turn made, oldest first. */
export function renderOpenDiff(
  path: string,
  edits: readonly NonNullable<ToolFileSection['hunks']>[],
): TemplateResult {
  const showEdit = (event: Event) =>
    event.currentTarget?.dispatchEvent(
      SessionUiEvents.host({ kind: 'showEdit', path, edits }),
    );
  // prettier-ignore
  return html`<button type="button" class="clickable-link" @click=${showEdit}>${OPEN_DIFF}</button>`;
}

/** Paint every section of a tool row, in model order. A file section that
 *  only names `said`, the path the row's own line already shows, is not
 *  drawn again. An edit's file offers its diff after the sections. */
export function renderToolSections(
  model: ToolRowModel,
  terminal: boolean,
): TemplateResult {
  const said = model.headerPreview;
  let filePath = '';
  let openDiff: TemplateResult | undefined;
  const sections = model.sections.flatMap((section) => {
    if (section.kind === 'file') {
      filePath = section.path;
      if (section.hunks)
        openDiff = html`<div class="tool-use-section">
          ${renderOpenDiff(section.path, [section.hunks])}
        </div>`;
      if (section.path === said) return [];
    }
    // The header already names it, quoted as a call's summary writes it
    // ("Completed 'drafter'"). A bare substring would also match a short
    // name inside an unrelated word.
    if (
      section.kind === 'identifier' &&
      section.note === undefined &&
      said.includes(`'${section.value}'`)
    )
      return [];
    return [renderToolSection(section, filePath)];
  });
  if (openDiff) sections.push(openDiff);

  if (model.output.kind === 'shown') {
    const text = model.output.text.full;
    sections.push(
      buildToolUseSection(
        '',
        terminal
          ? html`<terminal-output
              class="tool-output-terminal"
              .text=${text}
            ></terminal-output>`
          : wrapInPre(text, 'tool-output-full'),
      ),
    );
  }

  // The shell exit status a failed call reported.
  if (model.exitCode !== undefined) {
    // prettier-ignore
    sections.push(html`<div class="tool-use-section tool-exit-code" dir="ltr">${toolExitLabel(model.exitCode)}</div>`);
  }

  const errorText = model.errorPreview?.full;
  if (errorText !== undefined) {
    sections.push(
      buildToolUseSection('Error:', wrapInPre(errorText, 'tool-error-content')),
    );
  }

  if (model.userInstruction) {
    sections.push(
      buildToolUseSection(
        TOOL_USER_FEEDBACK_LABEL,
        wrapInPre(model.userInstruction.full, 'tool-user-feedback'),
      ),
    );
  }

  if (model.showsNoOutputMarker) {
    // prettier-ignore
    sections.push(html`<div class="tool-use-section tool-no-output">${TOOL_NO_OUTPUT}</div>`);
  }

  return html`<div class="banner-content log-entry-content">${sections}</div>`;
}
