import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from 'ink';

import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { KeyHints, scrollKeyHints } from '@cli/tui/ui/KeyHints';
import { ToneLine } from '@cli/tui/ui/ToneLine';

import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollKeysTaken } from './ScrollableModalText';
import {
  DiffView,
  initialDiffScrollOffset,
  diffDisplayLines,
  wrapDiffDisplayLines,
} from '../render/DiffView';
import {
  COMPACT_SCROLLABLE_CONTENT_ROWS,
  compactAwareMaxScrollOffset,
  scrolledBodyLines,
  scrollPageRows,
} from '../render/scrollBounds';
import { useScrollableOffset } from '../state/useScrollableOffset';
import {
  type ToolEditContent,
  formatResultCount,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import type { ToolEditTuiRequest } from '../state/approvalQueue';
import { formatLineChanges } from '@ui/copy/format';
import { REQUEST_ASK } from '@ui/copy/requestCards';
import { previewUnavailable } from '@ui/copy/toolEditPreview';

/** The blank row above a spacious diff, and the one between a scrolling diff
 *  and its hint row. */
const DIFF_MARGIN_ROWS = 1;
/** The scroll-hint row under a spacious diff. */
const DIFF_HINT_ROWS = 1;

export function ToolEditRequest(
  props: RequestCardProps<ToolEditTuiRequest>,
): React.JSX.Element {
  const { data } = props.payload;
  const title = `${REQUEST_ASK.edit} ${data.relativePath}`;
  const { tui } = props.payload;
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={title}
      kind="toolEdit"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) =>
        tui.kind === 'preview' ? (
          <ToolEditDiff
            availableRows={props.availableRows}
            bodyRows={bodyRows}
            bodyWidth={bodyWidth}
            compact={compact}
            content={tui.content}
            payload={props.payload}
          />
        ) : (
          <>
            <Text dimColor>{formatLineChanges(data.lineChanges)}</Text>
            <ToneLine tone="warning" text={previewUnavailable(tui.reason)} />
          </>
        )
      }
    </ConfirmCard>
  );
}

function ToolEditDiff({
  availableRows,
  bodyRows,
  bodyWidth,
  compact,
  content,
  payload,
}: {
  readonly availableRows: number;
  readonly bodyRows: number;
  /** The columns the summary line wraps in and the diff takes. */
  readonly bodyWidth: number;
  /** The card is compact: the diff takes every row it has, with no
   *  margins or scroll hints. */
  readonly compact: boolean;
  /** The staged preview the diff shows. */
  readonly content: ToolEditContent;
  readonly payload: ToolEditTuiRequest;
}): React.JSX.Element {
  const feedbackMode = useContext(ScrollKeysTaken);
  const [feedbackExitCount, setFeedbackExitCount] = useState(0);
  const feedbackWasCompactRef = useRef(false);
  const { data } = payload;
  // The request's own diff, shared by the summary line and the inline view.
  const { hunks } = content;
  const summary = joinFacts([
    formatLineChanges(data.lineChanges),
    formatResultCount(hunks.length, 'hunk'),
  ]);
  const diffRows = bodyRows - wrappedRowCount(summary, bodyWidth);
  const maxDiffLines = compact
    ? Math.max(1, diffRows)
    : scrolledBodyLines({
        compactRows: 0,
        rows: diffRows,
        spaciousRows: 2 * DIFF_MARGIN_ROWS + DIFF_HINT_ROWS,
      });
  const compactDiffLayout =
    compact || maxDiffLines <= COMPACT_SCROLLABLE_CONTENT_ROWS;

  const diff = useMemo(() => diffDisplayLines(hunks), [hunks]);
  const lines = useMemo(
    () => wrapDiffDisplayLines(diff, bodyWidth),
    [diff, bodyWidth],
  );
  const maxScrollOffset = compactAwareMaxScrollOffset({
    maxDisplayLines: maxDiffLines,
    totalLines: lines.length,
  });
  const initialScrollOffset = useMemo(
    () => initialDiffScrollOffset(lines, maxDiffLines),
    [lines, maxDiffLines],
  );
  // A note that squeezed the diff into its compact layout moved the scroll
  // window, so closing that note restores the initial offset.
  useEffect(() => {
    if (feedbackMode) {
      if (compactDiffLayout) feedbackWasCompactRef.current = true;
    } else if (feedbackWasCompactRef.current) {
      feedbackWasCompactRef.current = false;
      setFeedbackExitCount((count) => count + 1);
    }
  }, [compactDiffLayout, feedbackMode]);
  const scrollResetKey = useMemo(
    () => ({ availableRows, bodyWidth, feedbackExitCount, hunks, payload }),
    [availableRows, bodyWidth, feedbackExitCount, hunks, payload],
  );
  const { scrollOffset, scrollable: diffScrollable } = useScrollableOffset({
    // The rejection note owns ↑/↓ while it is open.
    active: !feedbackMode,
    initialOffset: initialScrollOffset,
    maxScrollOffset,
    pageRows: scrollPageRows({ maxDisplayLines: maxDiffLines }),
    resetKey: scrollResetKey,
  });

  const showsScrollHints =
    diffScrollable && !compactDiffLayout && !feedbackMode;
  return (
    <>
      <Text dimColor>{summary}</Text>
      <Box
        marginTop={compactDiffLayout ? 0 : DIFF_MARGIN_ROWS}
        // The card's footer has a blank row of its own.
        marginBottom={showsScrollHints ? DIFF_MARGIN_ROWS : 0}
        flexDirection="column"
      >
        <DiffView
          lines={lines}
          maxDisplayLines={maxDiffLines}
          scrollOffset={scrollOffset}
          width={bodyWidth}
        />
      </Box>
      {showsScrollHints ? (
        <KeyHints hints={scrollKeyHints('scroll diff')} />
      ) : null}
    </>
  );
}
