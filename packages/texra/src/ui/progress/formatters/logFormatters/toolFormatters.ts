/**
 * Tool-use row painter.
 *
 * Everything this card says about a call — its header label and preview, the
 * structured sections, whether the output block is shown at all, the error
 * text and the user instruction — comes from `ToolRow.model`
 * (`toolRowModel` in `@texra-ai/worldline/transcript`). This file paints that
 * model with Lit and applies the webview's own widths, icons, and live
 * controls.
 */

// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';

// Local imports - transcript and presentation
import {
  isScriptCall,
  normalizeToolName,
  rowHeadline,
  type ToolRow,
  type WebSearchRow,
} from '@texra-ai/worldline/transcript';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import { statusGlyph, TOOL_STATUS, toolRowLook } from '@ui/copy/runStatus';
import { ICON_NAMES, type IconName } from '@ui/wa/iconNames';
import { buildDetailsCard, buildDetailsSummary } from '../htmlBuilders';
import { renderToolSections } from './toolFormatters/toolSections';

// Side-effect imports - register the card and timer
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@ui/progress/components/ToolTimer';

/** The names the toolkit draws: a plugin names its tools' icons as plain
 *  strings, since the app's modules do not import the toolkit. */
const DRAWN_ICONS: ReadonlyMap<string, IconName> = new Map(
  ICON_NAMES.map((name) => [name, name]),
);

/**
 * A tool or web search opens in place. An open call of an
 * interrupted run (`model.status`) is not running: nothing works on it
 * until Resume, so it shows no spinner or timer.
 */
export function formatToolUseTemplate(
  row: ToolRow | WebSearchRow,
  tools: HostSnapshot['tools'],
): TemplateResult {
  if (row.kind === 'webSearch') {
    return buildDetailsCard({
      summary: buildDetailsSummary({
        iconName: 'globe',
        label: rowHeadline(row),
        labelClass: 'tool-use-title',
      }),
      body: () => html`<div class="banner-content log-entry-content"></div>`,
      classes: { 'tool-use-details': true, 'activity-row': true },
    });
  }
  const { model } = row;
  const normalizedToolName = normalizeToolName(row.log.toolName.trim());
  const body = (said: string) =>
    renderToolSections(
      model,
      model.kind === 'bash' ||
        tools.terminalOutput.includes(normalizedToolName),
      said,
    );
  // The script stage already supplies the summary and disclosure. Its line
  // is cut to the width it has, so the body says everything.
  if (isScriptCall(row)) return body('');
  const running = model.status === 'in_progress';
  const stopped = model.status === 'interrupted';
  const look = toolRowLook(model);
  const showAsError = look.tone === 'danger';

  // A card wears its tool's icon unless its state has something to say:
  // the user's feedback, an interruption or a failure.
  let iconName: IconName;
  // Whether the row's icon is the tool's own, so it names the tool.
  let iconNamesTool = false;
  if (model.userInstruction !== undefined || stopped || showAsError) {
    iconName = statusGlyph(look);
  } else {
    const icon = tools.icons[normalizedToolName];
    const own = icon === undefined ? undefined : DRAWN_ICONS.get(icon);
    iconNamesTool = own !== undefined;
    iconName = own ?? 'wrench';
  }

  const { headerPreview } = model;

  // Live timer for in-progress tools, with timeout limit when available
  // prettier-ignore
  const timerTemplate = running ? html`<tool-timer .startTime=${row.timestamp} .timeoutMs=${model.timeoutMs ?? 0}></tool-timer>` : nothing;

  // prettier-ignore
  const stoppedTemplate = stopped ? html`<span class="tool-interrupted">${TOOL_STATUS.interrupted.word}</span>` : nothing;
  // The failure icon is decorative. Announce the state on the summary too.
  const failed = showAsError
    ? html`<span class="visually-hidden"> — ${TOOL_STATUS.failed.word}</span>`
    : nothing;

  // A row says what its call did once. Beside the tool's own icon, the
  // sentence the call reports ("Read notes.tex") needs no "read_file" before
  // it; the name is spelled out where no icon of the tool's stands for it
  // (a generic or a state icon, a spinner) or the row has nothing else to say.
  // Nor is it spelled out before a sentence that opens with it ("plan Plan
  // approved").
  const opensWithName = headerPreview
    .toLowerCase()
    .startsWith(model.headerLabel.toLowerCase());
  const named =
    headerPreview === '' || (!opensWithName && (!iconNamesTool || running));
  return buildDetailsCard({
    summary: buildDetailsSummary({
      iconName,
      running: running && model.userInstruction === undefined,
      label: named ? model.headerLabel : '',
      title: named ? undefined : model.headerLabel,
      labelClass: 'tool-use-title',
      detail: headerPreview || undefined,
      extraContent: html`${failed}${timerTemplate}${stoppedTemplate}`,
    }),
    body: () => body(headerPreview),
    // The script's source stays behind its title while its calls run, and a
    // failed edit's diff, which changed nothing, behind its error.
    open:
      model.kind !== 'script' && (running || (model.isEdit && !showAsError)),
    classes: {
      'tool-use-details': true,
      'activity-row': true,
      'tool-use-error': showAsError,
      'tone-danger': showAsError,
      'tool-use-in-progress': running,
      [`tone-${TOOL_STATUS.in_progress.tone}`]: running,
      'tool-use-interrupted': stopped,
      [`tone-${TOOL_STATUS.interrupted.tone}`]: stopped,
    },
  });
}
