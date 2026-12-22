// The terminal paints a shared tool card as styled text, blocks of output
// and patch previews. Row counts and Ctrl-T read the same blocks as Ink.

// Third-party imports
import stringWidth from 'string-width';

// Local imports - shared schemas and utilities
import {
  collapseWhitespace,
  FACT_SEPARATOR,
  truncateWithEllipsis,
} from '@texra-ai/worldline/schemas';
import {
  isScriptCall,
  type ToolSection,
  type ToolSectionFile,
  type TranscriptText,
} from '@texra-ai/worldline/transcript';
import { buildDiffHunks } from '@texra-ai/worldline/plugins';
import { formatAgentProposalFileGroup } from '@cli/runtime/approval/approvalSummaries';
import {
  safeTerminalText,
  truncateSummaryToWidth,
} from '@cli/runtime/terminal/terminalText';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { STATUS_DOT, TOOL_OUTPUT_PREFIX } from '@cli/tui/ui/glyphs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import type { ToolRow } from '@cli/chat/tui/state/sessionView';
import {
  TOOL_NO_OUTPUT,
  TOOL_STATUS,
  TOOL_USER_FEEDBACK_LABEL,
  toolExitLabel,
  toolRowLook,
} from '@ui/copy/runStatus';
import { formatLineChanges, formatLineRange } from '@ui/copy/format';

// Local imports - CLI TUI rendering
import {
  diffDisplayLines,
  type DiffDisplayLine,
  wrapDiffDisplayLines,
} from '../render/DiffView';
import { cornerBlock, elidedTextLines } from '../render/transcriptRowLines';

/** Combined left padding of the two nested boxes wrapping the patch diff. */
export const PATCH_PREVIEW_INDENT = 4;
/** Left indent of a script call's one-line row under its script card. */
const SCRIPT_CALL_INDENT = '  ';
const MAX_HEADER_PREVIEW = 80;
// Header chrome around the preview: `● ` plus ` (` and `)`.
const HEADER_CHROME_COLS = 5;
// Below this many remaining columns, drop the preview instead of overflowing
// the row.
const MIN_HEADER_PREVIEW = 4;
// The head/tail budget bounds line *count*. A tool's stdout can also be a
// single, arbitrarily long "line" with no newlines to elide against (e.g. a
// `rg` match inside a minified bundle) — cap each rendered line's width too,
// so one pathological line can't blow past the budget it was bounded by.
const OUTPUT_LINE_MAX_CHARS = 2000;

// Preview elides long bodies in live and finalized rows. Only
// the transcript reader includes output withheld from the tool card.
type ToolDisplayMode = 'preview' | 'reader';

interface DisplayLineOptions {
  readonly mode?: ToolDisplayMode;
  readonly width?: number;
}

/** One styled fragment of a tool row. */
interface ToolDisplaySpan {
  readonly text: string;
  readonly bold?: boolean;
  readonly color?: string;
  readonly dim?: boolean;
}

interface InlinePatchGroup {
  readonly fileLabel: string;
  readonly lines: readonly DiffDisplayLine[];
}

/** A corner block is one output with one style. Both the painter and the
 *  reader use the lines directly, even for an entire command's output. */
export type ToolDisplayLine =
  | { readonly kind: 'row'; readonly spans: readonly ToolDisplaySpan[] }
  | {
      readonly kind: 'block';
      readonly lines: readonly string[];
      readonly color?: string;
    }
  | {
      readonly kind: 'patch';
      readonly groups: readonly InlinePatchGroup[];
    };

function row(spans: readonly ToolDisplaySpan[]): ToolDisplayLine {
  return Object.freeze({
    kind: 'row',
    spans: Object.freeze(spans.map((span) => Object.freeze(span))),
  });
}

const CORNER_PREFIX_SPAN: ToolDisplaySpan = Object.freeze({
  text: TOOL_OUTPUT_PREFIX,
  dim: true,
});

function cornerRows(
  lines: readonly string[],
  color?: string,
): ToolDisplayLine[] {
  return lines.length ? [{ kind: 'block', lines, color }] : [];
}

/** The terminal's own budget over one of the row's untruncated texts. The
 * per-line cap only protects the head/tail *budgeted* rendering from one
 * pathological line — when elide is false (the Ctrl-T full print), the
 * caller already wraps every line to terminal columns, so leave lines
 * uncapped there rather than silently cutting the "full output" view. */
function elidedLines(text: TranscriptText, elide: boolean): readonly string[] {
  const lines = elidedTextLines(text, elide);
  return elide
    ? lines.map((line) => truncateWithEllipsis(line, OUTPUT_LINE_MAX_CHARS))
    : lines;
}

/** A labeled block that collapses onto its label when it is one line long. */
function labeledLines(
  label: string,
  text: TranscriptText,
  elide: boolean,
): string[] {
  const lines = elidedLines(text, elide);
  return lines.length === 1 ? [`${label} ${lines[0]}`] : [label, ...lines];
}

/** The failure block: the error text when there is one (a call the run's
 *  end cut short reads its note), and the status word when a call failed
 *  without saying why, as an interrupted call says its own: the dot's
 *  colour alone does not survive a copy out of scrollback. A user-feedback
 *  rejection has no error of its own — its `Feedback:` block is the whole
 *  story. */
function toolErrorLines({ model }: ToolRow, elide: boolean): readonly string[] {
  if (model.errorPreview) return elidedLines(model.errorPreview, elide);
  return toolRowLook(model).tone === 'danger' ? [TOOL_STATUS.failed.word] : [];
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function labeled(label: string, value: string): string {
  return label ? `${label} ${value}` : value;
}

function sectionFileLine(file: ToolSectionFile): string {
  const note = file.note ? ` (${file.note})` : '';
  const changes = file.lineChanges
    ? ` (${formatLineChanges(file.lineChanges)})`
    : '';
  return `${file.path}${note}${changes}`;
}

function sectionLines(section: ToolSection, elide: boolean): readonly string[] {
  switch (section.kind) {
    case 'identifier':
      return [
        labeled(
          section.label,
          `${section.value}${section.note ? ` (${section.note})` : ''}`,
        ),
      ];
    case 'status':
      return [labeled(section.label, TOOL_STATUS[section.status].word)];
    case 'badges':
      return [labeled(section.label, section.badges.join(', '))];
    case 'file': {
      const range = formatLineRange(section.startLine, section.endLine);
      // The path vocabulary matters in a terminal, where nothing is clickable:
      // a memory or run path is not a workspace file.
      const namespace =
        section.namespace === 'workspace' ? '' : ` [${section.namespace}]`;
      return [labeled(section.label, `${section.path}${range}${namespace}`)];
    }
    case 'fileList':
      return [
        section.label,
        ...section.files.map((file) => `  ${sectionFileLine(file)}`),
      ];
    case 'fileGroups':
      return [
        section.label,
        ...section.groups.map(
          (group) =>
            `  ${formatAgentProposalFileGroup(group.label, group.files, elide ? undefined : Infinity)}`,
        ),
      ];
    case 'text':
    case 'code':
      return section.label
        ? labeledLines(section.label, section.text, elide)
        : elidedLines(section.text, elide);
    case 'diff':
      // Rendered as a rich patch block, not as text rows.
      return [];
  }
}

/**
 * Sections the header already says. Row density is the terminal's half of the
 * shared model's contract, and both of these restate the header preview rather
 * than adding anything to it:
 *
 *  - a `file` section with no line range — `deriveToolInputPreview` read the
 *    very same `path`/`file_path` key to build the preview;
 *  - the unlabeled `yaml` dump the shared default builder emits for a tool
 *    with no structured sections of its own, and its `shell` dump. A bash
 *    call keeps its command when a description heads the row, so its dump is
 *    redundant only when the header is that command; for any other tool the
 *    dump's `command` is a sub-command name (`list`), never worth a block.
 *
 * A file body (`file` language) and every labeled section carry content
 * of their own and always paint. A script's source is the exception: the card
 * names its title and shows its returned value, while the source stays in the
 * Ctrl-T reader (the reader mode), as on the other hosts, whose script card is
 * collapsed until opened.
 */
function isHeaderRedundantSection(
  section: ToolSection,
  model: ToolRow['model'],
  mode: ToolDisplayMode,
): boolean {
  if (
    model.kind === 'script' &&
    mode !== 'reader' &&
    section.kind === 'code' &&
    section.label === ''
  )
    return true;
  if (!model.headerPreview) return false;
  if (section.kind === 'file') {
    return section.startLine === undefined && section.endLine === undefined;
  }
  if (section.kind !== 'code' || section.label !== '') return false;
  if (section.language === 'yaml') return true;
  if (section.language !== 'shell') return false;
  return (
    model.kind !== 'bash' ||
    collapseWhitespace(section.text.full) === model.headerPreview
  );
}

/**
 * The patch previews an edit-like call's diff sections describe. A failed edit
 * shows its error instead: the "before/after" it proposed never happened.
 */
function patchGroupsFromSections(
  sections: readonly ToolSection[],
  isError: boolean,
): readonly InlinePatchGroup[] {
  if (isError) return [];
  let fileLabel = 'edit';
  const groups: InlinePatchGroup[] = [];
  for (const section of sections) {
    if (section.kind === 'file') {
      if (section.path) fileLabel = section.path;
      continue;
    }
    if (section.kind !== 'diff') continue;
    const { hunks, timeout } = buildDiffHunks(section.oldText, section.newText);
    if (hunks.length > 0) {
      const label = safeTerminalText(section.fileLabel ?? fileLabel);
      groups.push({
        // A diff that timed out shows as a whole replacement; the label says
        // so, on the screen that shows it.
        fileLabel:
          timeout === undefined
            ? label
            : `${label} (diff timed out; shown as a whole replacement)`,
        lines: diffDisplayLines(hunks),
      });
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

interface ToolLayout {
  groups?: readonly InlinePatchGroup[];
  preview?: readonly ToolDisplayLine[];
  fitted?: {
    readonly width: number;
    readonly lines: readonly ToolDisplayLine[];
  };
}

function buildStyledLines(
  toolRow: ToolRow,
  mode: ToolDisplayMode,
  width: number | undefined,
  layout: ToolLayout,
): readonly ToolDisplayLine[] {
  const { model } = toolRow;
  const { output } = model;
  const elide = mode === 'preview';
  const compact = elide && isScriptCall(toolRow);
  const indent = compact ? SCRIPT_CALL_INDENT : '';
  const look = toolRowLook(model);
  // A script's call has no error block here, so its line says it failed: the
  // dot's color alone does not survive a copy out of scrollback.
  const outcome =
    compact && look.tone === 'danger'
      ? `${FACT_SEPARATOR}${TOOL_STATUS.failed.word}`
      : '';
  const budget =
    width === undefined
      ? MAX_HEADER_PREVIEW
      : width -
        indent.length -
        stringWidth(model.headerLabel) -
        outcome.length -
        HEADER_CHROME_COLS;
  const preview =
    budget >= MIN_HEADER_PREVIEW && model.headerPreview
      ? truncateSummaryToWidth(safeTerminalText(model.headerPreview), budget)
      : '';
  const isBashKind = model.kind === 'bash';
  const header = row([
    ...(indent ? [{ text: indent }] : []),
    {
      text: `${STATUS_DOT} `,
      color: TONE_PAINT[look.tone].color,
    },
    { text: model.headerLabel, bold: true },
    ...(preview
      ? [
          {
            text: ` (${preview})`,
            color: isBashKind ? COLOR_HINT : undefined,
            dim: !isBashKind,
          },
        ]
      : []),
    ...(outcome ? [{ text: outcome, color: TONE_PAINT.danger.color }] : []),
  ]);
  // The conversation shows one header per script call. Only the reader
  // needs the call's body, which can include a costly file diff.
  if (compact) return [header];

  const source = (layout.groups ??= patchGroupsFromSections(
    model.sections,
    model.status === 'failed',
  ));
  const groups =
    width === undefined || source.length === 0
      ? source
      : source.map(({ fileLabel, lines }) => ({
          fileLabel,
          lines: wrapDiffDisplayLines(lines, width - PATCH_PREVIEW_INDENT),
        }));
  const sectionRows = model.sections.flatMap((section) =>
    isHeaderRedundantSection(section, model, mode)
      ? []
      : // Section values are producer text too (paths, ids); a CR
        // in one opens a row rather than moving the cursor.
        cornerRows(
          sectionLines(section, elide).flatMap((line) =>
            safeTerminalText(line).split('\n'),
          ),
        ),
  );

  const outputRows =
    output.kind === 'shown' ? cornerRows(elidedLines(output.text, elide)) : [];
  const { exitCode } = model;
  const errorRows = cornerRows(
    toolErrorLines(toolRow, elide),
    TONE_PAINT.danger.color,
  );
  // An open call of an interrupted run says so in words: the dot's colour
  // alone does not survive a copy out of scrollback.
  const interruptedRows =
    model.status === 'interrupted'
      ? cornerRows(
          [TOOL_STATUS.interrupted.word],
          TONE_PAINT[TOOL_STATUS.interrupted.tone].color,
        )
      : [];
  const feedbackRows = model.userInstruction
    ? cornerRows(
        labeledLines(TOOL_USER_FEEDBACK_LABEL, model.userInstruction, elide),
      )
    : [];

  return [
    header,
    ...sectionRows,
    ...(groups.length > 0 ? [{ kind: 'patch' as const, groups }] : []),
    ...outputRows,
    ...(exitCode !== undefined
      ? [
          row([
            CORNER_PREFIX_SPAN,
            { text: toolExitLabel(exitCode), color: TONE_PAINT.danger.color },
          ]),
        ]
      : []),
    ...errorRows,
    ...interruptedRows,
    ...feedbackRows,
    ...(model.showsNoOutputMarker
      ? [row([CORNER_PREFIX_SPAN, { text: TOOL_NO_OUTPUT, dim: true }])]
      : []),
  ];
}

// Keep the unwrapped diff across resizes. Only the latest fitted card
// needs to survive alongside the original preview.
const styledLinesCache = new WeakMap<ToolRow, ToolLayout>();

export function toolUseStyledLines(
  toolRow: ToolRow,
  { width, mode = 'preview' }: DisplayLineOptions = {},
): readonly ToolDisplayLine[] {
  let layout = styledLinesCache.get(toolRow);
  if (!layout) {
    layout = {};
    styledLinesCache.set(toolRow, layout);
  }
  if (mode === 'reader') return buildStyledLines(toolRow, mode, width, layout);
  if (width === undefined) {
    return (layout.preview ??= buildStyledLines(toolRow, mode, width, layout));
  }
  if (layout.fitted?.width !== width) {
    layout.fitted = {
      width,
      lines: buildStyledLines(toolRow, mode, width, layout),
    };
  }
  return layout.fitted.lines;
}

/** Plain-text projection of the same styled lines, for row budgeting, static
 *  row counting, and ctrl+t full-output printing. */
export function toolUseDisplayLines(
  toolRow: ToolRow,
  options?: DisplayLineOptions,
): readonly string[] {
  const lines = toolUseStyledLines(toolRow, options).flatMap((line) =>
    line.kind === 'block'
      ? cornerBlock(line.lines)
      : line.kind === 'patch'
        ? line.groups.flatMap((group) => [
            `${TOOL_OUTPUT_PREFIX}${group.fileLabel}`,
            ...group.lines.map((row) => `  ${row.text}`),
          ])
        : [line.spans.map((span) => span.text).join('')],
  );
  // A file link or edit preview can stand in for the result on a card.
  // The reader includes that result in full.
  const { output } = toolRow.model;
  if (options?.mode === 'reader' && output.kind === 'withheld') {
    lines.push('Full output:');
    for (const line of elidedTextLines(output.text, false)) lines.push(line);
  }
  return lines;
}

/** Tool detail rows are separated from the next conversation entry. Derive
 *  that geometry from the same display-line model used by row budgeting. */
export function toolUseMarginBottomRows(
  toolRow: ToolRow,
  width?: number,
): 0 | 1 {
  // A patch contributes at least its file label beneath the header.
  return toolUseStyledLines(toolRow, { width }).length > 1 ? 1 : 0;
}
