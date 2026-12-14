// Pure viewport math for bounded pending transcript panes.

import type { TranscriptView } from '@texra-ai/worldline/schemas';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import {
  transcriptEntryLayout,
  transcriptEntryLayoutRows,
} from './transcriptEntryLayout';
import {
  isRenderableTranscriptEntry,
  scrollbackEnd,
} from './transcriptEntries';

const FAILED_ENTRY_ESTIMATE_ROWS = 1;

// Live mode captures the pending-pane paint contract: assistant text uses its
// capped raw tail, while rich tool rows keep one descriptor line per terminal
// row instead of being reflowed like plain projections.
function estimateLiveTranscriptEntryRows(
  entry: TranscriptRow,
  width: number,
): number {
  try {
    return transcriptEntryLayoutRows(
      transcriptEntryLayout(entry, { mode: 'live', width }),
    );
  } catch {
    // The entry itself renders through the same live layout inside its
    // `EntryErrorBoundary`, so the throw surfaces there as the inline failure
    // marker -- one row, which is what this reserves.
    return FAILED_ENTRY_ESTIMATE_ROWS;
  }
}

interface TranscriptEntrySelection {
  readonly entries: readonly TranscriptRow[];
  readonly rowLimits: ReadonlyMap<string, number>;
}

/** The newest live rows that fit, walking back at most to scrollback. */
export function selectTranscriptEntriesForViewport(
  { rows, finalRows }: Pick<TranscriptView, 'rows' | 'finalRows'>,
  working: boolean,
  maxRows: number,
  width: number,
): TranscriptEntrySelection {
  if (!Number.isFinite(maxRows) || maxRows <= 0) {
    return { entries: [], rowLimits: new Map() };
  }

  const selected: TranscriptRow[] = [];
  const rowLimits = new Map<string, number>();
  const from = scrollbackEnd(rows, 0, finalRows, working);
  let usedRows = 0;
  for (let index = rows.length - 1; index >= from; index -= 1) {
    const entry = rows[index];
    if (!working && (entry.kind === 'assistant' || entry.kind === 'log'))
      continue;
    if (!isRenderableTranscriptEntry(entry)) continue;
    const entryRows = estimateLiveTranscriptEntryRows(entry, width);
    if (usedRows + entryRows > maxRows) {
      if (selected.length === 0) {
        selected.unshift(entry);
        rowLimits.set(entry.id, maxRows);
      }
      break;
    }
    selected.unshift(entry);
    usedRows += entryRows;
  }
  return { entries: selected, rowLimits };
}
