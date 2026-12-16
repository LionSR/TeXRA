// One scrollable text section shared by ConfirmCard approval bodies (bash
// command, delegation prompt, plan objective) and the readers. Owns wrapping,
// scroll state, bounded slicing with overflow markers, the scroll KeyHints
// footer, and the rows its margins and hint row take from the `rows` it is
// given.

import { Chunk } from 'effect';
import { useContext, useMemo } from 'react';
import { Box, Text } from 'ink';

import { clampModalWidth } from '@cli/tui/ui/theme';
import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import { KeyHints, scrollKeyHints, type KeyHint } from '@cli/tui/ui/KeyHints';
import { ConfirmCardFeedback } from './ConfirmCard';
import {
  boundedScrollableLines,
  compactAwareMaxScrollOffset,
  COMPACT_SCROLLABLE_CONTENT_ROWS,
  scrolledBodyLines,
  scrollPageRows,
} from '../render/scrollBounds';
import { useScrollableOffset } from '../state/useScrollableOffset';

/** The blank row above and below a spacious body that does not scroll. */
const SPACIOUS_MARGIN_ROWS = 1;

interface ScrollableModalTextProps {
  readonly continuationPrefix?: string;
  readonly firstLinePrefix?: string;
  /** Paint a reader's footer below the body: the scroll keys while there is
   *  anything to scroll, then these. Replaces the scroll-only hint row. */
  readonly footerHints?: readonly KeyHint[];
  /** Qualifies single-row overflow markers (e.g. `prompt row`), in the singular. */
  readonly hiddenNoun?: string;
  /** Rows the text may take, its margins and scroll-hint row included. */
  readonly rows: number;
  /** Override the shared modal floor for exceptionally narrow readers. */
  readonly minContentWidth?: number;
  /** Suppress the spacious blank margins (e.g. a metadata row sits above). */
  readonly marginWhenSpacious?: boolean;
  /** What counts as "new content" for the purpose of restoring the initial
   *  scroll position. Defaults to the text itself, which is right for a modal
   *  whose body is replaced wholesale. A view over a growing transcript passes
   *  something stabler (the stream id), so appended rows do not yank the
   *  reader back from wherever it scrolled to. */
  readonly resetKey?: unknown;
  /** Suppress the hint row where no row is budgeted for it (compact cards). */
  readonly showScrollHints?: boolean;
  /** ↑/↓ hint verb, e.g. `scroll command`. */
  readonly scrollHint: string;
  /** A modal supplies prose to wrap. A growing transcript supplies
   * its display lines directly and opens at the bottom. */
  readonly text: string | Chunk.Chunk<string>;
  readonly trimWrappedLeadingWhitespace?: boolean;
  /** Content width in columns (already inside the card decoration). */
  readonly width: number;
}

export function ScrollableModalText(
  props: ScrollableModalTextProps,
): React.JSX.Element {
  const {
    footerHints,
    hiddenNoun,
    marginWhenSpacious,
    minContentWidth,
    resetKey,
    rows,
    scrollHint,
    showScrollHints,
    text,
    trimWrappedLeadingWhitespace,
    width,
  } = props;
  const continuationPrefix = props.continuationPrefix ?? '';
  const firstLinePrefix = props.firstLinePrefix ?? '';
  const contentWidth = clampModalWidth(width, minContentWidth);
  const lines = useMemo(() => {
    if (typeof text !== 'string') return text;
    return Chunk.fromArrayUnsafe(
      text.split('\n').flatMap((line, index) => {
        const prefixed = `${index === 0 ? firstLinePrefix : continuationPrefix}${line}`;
        if (!prefixed) return [''];
        const wrapped = wrapAnsiToWidth(prefixed, contentWidth).split('\n');
        // Keep spaces in commands, where quoted whitespace is meaningful.
        return trimWrappedLeadingWhitespace
          ? wrapped.map((part, i) => (i === 0 ? part : part.trimStart()))
          : wrapped;
      }),
    );
  }, [
    text,
    contentWidth,
    firstLinePrefix,
    continuationPrefix,
    trimWrappedLeadingWhitespace,
  ]);
  // A spacious body draws its blank margins only while it does not scroll and
  // its hint row only while it does, so it keeps room for the larger of the
  // two; a compact one keeps room for the hint row.
  const hintRows = showScrollHints === false ? 0 : 1;
  const maxRows = scrolledBodyLines({
    compactRows: hintRows,
    rows,
    spaciousRows: Math.max(
      marginWhenSpacious === false ? 0 : 2 * SPACIOUS_MARGIN_ROWS,
      hintRows,
    ),
  });
  const maxScrollOffset = compactAwareMaxScrollOffset({
    maxDisplayLines: maxRows,
    totalLines: lines.length,
  });
  // Release ↑/↓ while the enclosing card's feedback input owns them.
  const scrollActive = !useContext(ConfirmCardFeedback);
  const { scrollOffset, scrollable } = useScrollableOffset({
    active: scrollActive,
    initialOffset: typeof text === 'string' ? 0 : maxScrollOffset,
    maxScrollOffset,
    resetKey: resetKey ?? text,
    pageRows: scrollPageRows({
      maxDisplayLines: maxRows,
    }),
  });
  const compactLayout = maxRows <= COMPACT_SCROLLABLE_CONTENT_ROWS;
  const displayLines = boundedScrollableLines({
    hiddenNoun,
    lines,
    maxDisplayLines: maxRows,
    scrollOffset,
    width,
  });

  return (
    <>
      <Box
        marginY={
          scrollable || compactLayout || marginWhenSpacious === false
            ? 0
            : SPACIOUS_MARGIN_ROWS
        }
        width={contentWidth}
        flexDirection="column"
      >
        {displayLines.map((line, index) => (
          <Text key={index} dimColor={typeof line !== 'string'}>
            {(typeof line === 'string' ? line : line.text) || ' '}
          </Text>
        ))}
      </Box>
      {footerHints ? (
        <Box marginTop={1}>
          <KeyHints
            hints={[
              ...(scrollable ? scrollKeyHints(scrollHint) : []),
              ...footerHints,
            ]}
            wrap
          />
        </Box>
      ) : (
        scrollable &&
        maxRows > 1 &&
        scrollActive &&
        showScrollHints !== false && <ScrollHints action={scrollHint} />
      )}
    </>
  );
}

/** The ↑/↓ + PgUp/PgDn strip under a scrollable modal body. */
export function ScrollHints({
  action,
}: {
  readonly action: string;
}): React.JSX.Element {
  return <KeyHints hints={scrollKeyHints(action)} />;
}
