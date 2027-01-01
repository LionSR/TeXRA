// One scrollable text section shared by a Bot review and the
// readers. Owns wrapping,
// scroll state, bounded slicing with overflow markers, the scroll KeyHints
// footer, and the rows its margins and hint row take from the `rows` it is
// given.

import { Chunk } from 'effect';
import { createContext, useContext, useMemo } from 'react';
import { Box, Text } from 'ink';

import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import { KeyHints, scrollKeyHints, type KeyHint } from '@cli/tui/ui/KeyHints';
import { LinkedText } from '@cli/tui/ui/LinkedText';
import {
  boundedScrollableLines,
  compactAwareMaxScrollOffset,
  scrollPageRows,
} from '../render/scrollBounds';
import { useScrollableOffset } from '../state/useScrollableOffset';

/** True while something else on screen owns the scroll keys (a question's
 *  card, a draft of several lines), so the text releases them. */
export const ScrollKeysTaken = createContext(false);

interface ScrollableModalTextProps {
  /** Paint a reader's footer below the body: the scroll keys while there is
   *  anything to scroll, then these. */
  readonly footerHints?: readonly KeyHint[];
  /** Qualifies single-row overflow markers (e.g. `prompt row`), in the singular. */
  readonly hiddenNoun?: string;
  /** Rows the text may take. */
  readonly rows: number;
  /** What counts as "new content" for the purpose of restoring the opening
   *  scroll position. Defaults to the text itself, which is right for a modal
   *  whose body is replaced wholesale. A view over a growing transcript passes
   *  something stabler (the stream id), so appended rows do not yank the
   *  reader back from wherever it scrolled to. */
  readonly resetKey?: unknown;
  /** ↑/↓ hint verb, e.g. `scroll command`. */
  readonly scrollHint: string;
  /** A modal supplies prose to wrap. A growing transcript supplies
   * its display lines directly, opens at the bottom and follows it. */
  readonly text: string | Chunk.Chunk<string>;
  /** Content width in columns (already inside the card decoration). */
  readonly width: number;
}

export function ScrollableModalText(
  props: ScrollableModalTextProps,
): React.JSX.Element {
  const { footerHints, hiddenNoun, resetKey, rows, scrollHint, text, width } =
    props;
  const lines = useMemo(() => {
    if (typeof text !== 'string') return text;
    return Chunk.fromArrayUnsafe(
      text
        .split('\n')
        .flatMap((line) =>
          line ? wrapAnsiToWidth(line, width).split('\n') : [''],
        ),
    );
  }, [text, width]);
  const maxRows = Math.max(1, rows);
  const maxScrollOffset = compactAwareMaxScrollOffset({
    maxDisplayLines: maxRows,
    totalLines: lines.length,
  });
  const scrollActive = !useContext(ScrollKeysTaken);
  const { scrollOffset, scrollable } = useScrollableOffset({
    active: scrollActive,
    initialOffset: typeof text === 'string' ? 0 : Infinity,
    maxScrollOffset,
    resetKey: resetKey ?? text,
    pageRows: scrollPageRows({
      maxDisplayLines: maxRows,
    }),
  });
  const displayLines = boundedScrollableLines({
    hiddenNoun,
    lines,
    maxDisplayLines: maxRows,
    scrollOffset,
    width,
  });

  const Line = typeof text === 'string' ? Text : LinkedText;
  return (
    <>
      <Box width={width} flexDirection="column">
        {displayLines.map((line, index) => (
          <Line key={index} dimColor={typeof line !== 'string'}>
            {(typeof line === 'string' ? line : line.text) || ' '}
          </Line>
        ))}
      </Box>
      {footerHints && (
        <Box marginTop={1}>
          <KeyHints
            hints={[
              ...(scrollable ? scrollKeyHints(scrollHint) : []),
              ...footerHints,
            ]}
            wrap
          />
        </Box>
      )}
    </>
  );
}
