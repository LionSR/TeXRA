/**
 * Entry point for progress-view formatters: one painter per transcript-row
 * kind.
 *
 * Membership (which rows exist at all) is decided once by the transcript
 * row builders (`@texra-ai/worldline/transcript`). This map is exhaustive over
 * `TranscriptRowKind`, so a new row kind is a compile error here rather than a
 * row that silently never paints.
 */

// Third-party imports
import { html, type TemplateResult } from 'lit';

// Local imports - shared transcript model
import type { RunId } from '@texra-ai/worldline/schemas';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';

// Local imports - formatter helpers
import '@ui/progress/components/CompactionActivity';
import { formatRenderError } from './htmlBuilders';
import { formatBannerContentTemplate } from './logFormatters/bannerFormatters';
import { formatContextManagementTemplate } from './logFormatters/contextManagementFormatters';
import {
  formatDefaultLogMessageTemplate,
  formatErrorTemplate,
  formatUserMessageTemplate,
} from './logFormatters/messageFormatters';
import { formatToolUseTemplate } from './logFormatters/toolFormatters';
import type {
  TranscriptRow,
  TranscriptRowKind,
} from '@texra-ai/worldline/transcript';

import type { ConversationOrigin } from '@ui/progress/sessionSurfaces';

/** Each row kind's row: indexing it by a kind parameter keeps the pairing. */
type RowMap = { [K in TranscriptRowKind]: TranscriptRow & { kind: K } };

/** `tools`: how the host paints tool calls. `runId`: whose row it is. */
type RowFormatters = {
  [K in TranscriptRowKind]: (
    row: RowMap[K],
    tools: HostSnapshot['tools'],
    runId: RunId,
    origin?: ConversationOrigin,
  ) => TemplateResult;
};

/** One painter per row kind. Exhaustive by construction. */
const ROW_FORMATTERS: RowFormatters = {
  assistant: formatBannerContentTemplate,
  thinking: formatBannerContentTemplate,
  user: (row, _tools, _runId, origin) => formatUserMessageTemplate(row, origin),
  error: formatErrorTemplate,
  tool: formatToolUseTemplate,
  webSearch: formatToolUseTemplate,
  contextManagement: formatContextManagementTemplate,
  compactionActivity: ({ status, label }) =>
    html`<compaction-activity
      .status=${status}
      .label=${label}
    ></compaction-activity>`,
  log: formatDefaultLogMessageTemplate,
};

/** Label a render failure by what failed to render. */
function renderLabel(row: TranscriptRow): string {
  if (row.kind !== 'tool') return row.kind;
  const toolName = row.log.toolName.trim();
  return toolName ? `tool use (${toolName})` : 'tool use';
}

/** Format a transcript row for direct Lit rendering. */
export function formatLogEntry(
  row: TranscriptRow,
  tools: HostSnapshot['tools'],
  runId: RunId,
  origin?: ConversationOrigin,
): TemplateResult {
  try {
    // Generic over the kind, so the painter and its row share one `K`.
    const paint = <K extends TranscriptRowKind>(kind: K, of: RowMap[K]) =>
      ROW_FORMATTERS[kind](of, tools, runId, origin);
    return paint(row.kind, row);
  } catch (e) {
    return formatRenderError(renderLabel(row), e);
  }
}
