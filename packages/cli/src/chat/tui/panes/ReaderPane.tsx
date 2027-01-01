// The scrollable, closable reader over one run's full transcript (Ctrl-T), in
// the live region, so Esc restores the conversation as it was. The TUI never
// enters the alternate screen (see tui/terminalCleanup.ts).

import { Chunk } from 'effect';
import { useMemo } from 'react';
import { useInput, useWindowSize } from 'ink';

import { type RunId } from '@texra-ai/worldline/schemas';
import { ReaderPanel, readerLayout } from '@cli/tui/ui/BorderedPanel';
import { CLOSE_HINTS, READER_SCROLL_HINTS } from '@cli/tui/ui/KeyHints';

import { ScrollableModalText } from '../modals/ScrollableModalText';
import { useConversationRows } from '../state/transcript';
import { useTranscriptLines } from '../state/transcriptLines';

const EMPTY_TRANSCRIPT_TEXT = '(no output yet)';

/** A run's full transcript with this TUI's notices for it, as the
 *  conversation shows them, live while the reader is open. */
export function TranscriptReader({
  availableRows,
  onClose,
  runId,
  title,
}: {
  readonly availableRows: number;
  readonly onClose: () => void;
  readonly runId: RunId;
  readonly title: string;
}): React.JSX.Element {
  const { columns } = useWindowSize();
  const layout = readerLayout({
    availableRows,
    frameWidth: columns,
    hints: READER_SCROLL_HINTS,
    title,
  });
  useInput((_input, key) => {
    if (key.escape) onClose();
  });
  const transcript = useConversationRows(runId);
  const lines = useTranscriptLines(transcript, layout.contentWidth);
  const text = useMemo(() => {
    // Trim only the end, preserving the rest of the layout.
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = Chunk.getUnsafe(lines, i);
      const last = line.trimEnd();
      if (last)
        return last === line
          ? Chunk.take(lines, i + 1)
          : Chunk.append(Chunk.take(lines, i), last);
    }
    return Chunk.of(EMPTY_TRANSCRIPT_TEXT);
  }, [lines]);
  return (
    <ReaderPanel layout={layout} title={title}>
      {layout.bodyRows > 0 ? (
        <ScrollableModalText
          footerHints={layout.showFooter ? CLOSE_HINTS : undefined}
          hiddenNoun="transcript row"
          rows={layout.bodyRows}
          resetKey={runId}
          scrollHint="scroll"
          text={text}
          width={layout.contentWidth}
        />
      ) : null}
    </ReaderPanel>
  );
}
