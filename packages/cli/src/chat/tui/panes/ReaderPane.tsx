// Scrollable, closable readers over one run: its full transcript (Ctrl-T) and
// its plan. Ctrl-T's predecessor printed the transcript straight into terminal
// scrollback, which the terminal owns and nothing can take back. A reader
// renders in the live region instead, so Esc restores the conversation exactly
// as it was. ↑/↓ scrolls line by line; PgUp/PgDn pages.
//
// The TUI never enters the alternate screen (see tui/terminalCleanup.ts), so a
// full-screen pager is not an option here, this is an ordinary foreground
// surface, sized by the same row budget every other one uses.

import { Chunk } from 'effect';
import { useMemo } from 'react';
import { useInput, useWindowSize } from 'ink';

import { runViewOf, planOf, type RunId } from '@texra-ai/worldline/schemas';
import { ReaderPanel, readerLayout } from '@cli/tui/ui/BorderedPanel';
import { CLOSE_HINTS, READER_SCROLL_HINTS } from '@cli/tui/ui/KeyHints';

import { ScrollableModalText } from '../modals/ScrollableModalText';
import { listing } from '../state/sessionView';
import { useConversationRows } from '../state/transcript';
import { useTranscriptLines } from '../state/transcriptLines';
import { useSignal } from '../state/useSignal';

const EMPTY_TRANSCRIPT_TEXT = '(no output yet)';

interface ReaderProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  readonly runId: RunId;
  readonly title: string;
}

function useReaderLayout({ availableRows, title }: ReaderProps) {
  const { columns } = useWindowSize();
  return readerLayout({
    availableRows,
    frameWidth: Math.max(1, columns),
    hints: READER_SCROLL_HINTS,
    title,
  });
}

function ReaderPane({
  layout,
  onClose,
  runId,
  title,
  hiddenNoun,
  text,
}: ReaderProps & {
  readonly layout: ReturnType<typeof readerLayout>;
  readonly hiddenNoun: string;
  readonly text: string | Chunk.Chunk<string>;
}): React.JSX.Element {
  useInput((_input, key) => {
    if (key.escape) onClose();
  });

  return (
    <ReaderPanel layout={layout} title={title}>
      {layout.bodyRows > 0 ? (
        <ScrollableModalText
          footerHints={layout.showFooter ? CLOSE_HINTS : undefined}
          hiddenNoun={hiddenNoun}
          marginWhenSpacious={false}
          rows={layout.bodyRows}
          minContentWidth={1}
          resetKey={runId}
          scrollHint="scroll"
          showScrollHints={false}
          text={text}
          width={layout.contentWidth}
        />
      ) : null}
    </ReaderPanel>
  );
}

/** A run's full transcript with this TUI's notices for it, as the
 *  conversation shows them, live while the reader is open. */
export function TranscriptReader(props: ReaderProps): React.JSX.Element {
  const layout = useReaderLayout(props);
  const transcript = useConversationRows(props.runId);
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
    <ReaderPane
      {...props}
      layout={layout}
      hiddenNoun="transcript row"
      text={text}
    />
  );
}

/** A run's plan as the view the chat renders states it, live. */
export function WorkPlanReader(props: ReaderProps): React.JSX.Element {
  const run = runViewOf(useSignal(listing), props.runId);
  const objective = (run ? planOf(run) : null)?.objective ?? '(no objective)';
  const layout = useReaderLayout(props);
  const text = `Objective\n${objective}`;
  return (
    <ReaderPane
      {...props}
      layout={layout}
      hiddenNoun="work plan row"
      text={text}
    />
  );
}
