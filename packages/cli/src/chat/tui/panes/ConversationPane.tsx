// Third-party imports
import { Result } from 'effect';
import { Box } from 'ink';
import { memo } from 'react';

// Local imports - conversation
import type { ConversationRows } from '../state/transcript';
import { EntryErrorBoundary } from './EntryErrorBoundary';
import { LiveTranscriptEntry } from './TranscriptEntry';
import {
  isRenderableTranscriptEntry,
  scrollbackEnd,
} from './transcriptEntries';
import {
  transcriptEntryLayout,
  transcriptEntryLayoutRows,
} from './transcriptEntryLayout';

/** Walk back from the newest live entry until the pane is full. Only the
 * newest entry can be clipped. Each entry paints the layout that fit. */
export const ConversationPane = memo(function ConversationPane({
  maxRows,
  transcript,
  width,
}: {
  readonly transcript: ConversationRows;
  readonly width: number;
  readonly maxRows: number;
}): React.JSX.Element {
  const from = scrollbackEnd(transcript, 0);
  const entries: React.JSX.Element[] = [];
  let remaining = Number.isFinite(maxRows) ? maxRows : 0;
  for (let i = transcript.length - 1; i >= from && remaining > 0; i -= 1) {
    const entry = transcript.rowAt(i);
    if (!isRenderableTranscriptEntry(entry)) continue;
    // The row above, printed or live, may already leave the blank row
    // between them.
    let above = i - 1;
    while (above >= 0 && !isRenderableTranscriptEntry(transcript.rowAt(above)))
      above -= 1;
    // A failed layout uses the one line its boundary will print. Unwrap
    // inside the boundary so it reports the original error.
    const layout = Result.try(() =>
      transcriptEntryLayout(entry, {
        mode: 'live',
        previousEntry: above < 0 ? undefined : transcript.rowAt(above),
        width,
      }),
    );
    const height = Result.isSuccess(layout)
      ? transcriptEntryLayoutRows(layout.success)
      : 1;
    if (height > remaining && entries.length > 0) break;
    entries.push(
      <EntryErrorBoundary key={entry.id} label={entry.kind}>
        <LiveTranscriptEntry
          entry={entry}
          layout={layout}
          maxRows={height > remaining ? remaining : undefined}
        />
      </EntryErrorBoundary>,
    );
    remaining -= height;
  }
  return (
    <Box flexDirection="column" maxHeight={maxRows} overflowY="hidden">
      {entries.reverse()}
    </Box>
  );
});
