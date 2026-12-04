import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useWindowSize } from 'ink';

import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { ToneLine } from '@cli/tui/ui/ToneLine';
import { clampModalWidth, confirmCardContentWidth } from '@cli/tui/ui/theme';
import type { SurfaceDecision } from '@texra/shared/session/surfaceDecision';

import { ConfirmCard, ConfirmCardFeedback } from './ConfirmCard';
import { ScrollHints } from './ScrollableModalText';
import {
  DiffView,
  initialDiffScrollOffset,
  wrappedDiffDisplayLines,
} from '../render/DiffView';
import {
  COMPACT_SCROLLABLE_CONTENT_ROWS,
  compactAwareMaxScrollOffset,
  scrolledBodyLines,
  scrollPageRows,
} from '../render/scrollBounds';
import { useScrollableOffset } from '../state/useScrollableOffset';
import {
  type ApprovalBypassKind,
  type ToolEditContent,
  formatResultCount,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import type { ToolEditTuiRequest } from '../state/approvalQueue';
import { formatLineChanges } from '@ui/copy/format';
import { REQUEST_ASK } from '@ui/copy/requestCards';
import { previewUnavailable } from '@ui/copy/toolEditPreview';

const EDIT_DIFF_PADDING = 6;
const COMPACT_EDIT_APPROVAL_MAX_ROWS = 9;
/** The blank row above and below a spacious diff. */
const DIFF_MARGIN_ROWS = 1;
/** The scroll-hint row under a spacious diff. */
const DIFF_HINT_ROWS = 1;

interface ToolEditRequestProps {
  readonly availableRows: number;
  readonly payload: ToolEditTuiRequest;
  /** The run grant the request offers (`offeredGrant`). */
  readonly grant: ApprovalBypassKind | null;
  readonly onDecide: (decision: SurfaceDecision) => void;
}

export function ToolEditRequest(
  props: ToolEditRequestProps,
): React.JSX.Element {
  const { data } = props.payload;
  const title = `${REQUEST_ASK.edit} ${data.relativePath}`;
  const compact = props.availableRows <= COMPACT_EDIT_APPROVAL_MAX_ROWS;
  const { tui } = props.payload;
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      color={COLOR_HINT}
      title={title}
      kind="toolEdit"
      grant={props.grant}
      compact={compact}
      onDecide={props.onDecide}
    >
      {(bodyRows) =>
        tui.kind === 'preview' ? (
          <ToolEditDiff
            availableRows={props.availableRows}
            bodyRows={bodyRows}
            compact={compact}
            content={tui.content}
            payload={props.payload}
          />
        ) : (
          <>
            <Text dimColor>
              {joinFacts([
                formatLineChanges(data.addedLines, data.removedLines),
                `source: ${data.sourceTool}`,
              ])}
            </Text>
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
  compact,
  content,
  payload,
}: {
  readonly availableRows: number;
  readonly bodyRows: number;
  /** The card is compact: the diff takes every row it has, with no
   *  margins or scroll hints. */
  readonly compact: boolean;
  /** The staged preview the diff shows. */
  readonly content: ToolEditContent;
  readonly payload: ToolEditTuiRequest;
}): React.JSX.Element {
  const { columns } = useWindowSize();
  const feedbackMode = useContext(ConfirmCardFeedback);
  const [feedbackExitCount, setFeedbackExitCount] = useState(0);
  const feedbackWasCompactRef = useRef(false);
  const { data } = payload;
  const diffWidth = clampModalWidth(columns - EDIT_DIFF_PADDING);
  // The request's own diff, shared by the summary line and the inline view.
  const { hunks } = content;
  const summary = joinFacts([
    formatLineChanges(data.addedLines, data.removedLines),
    formatResultCount(hunks.length, 'hunk'),
    `source: ${data.sourceTool}`,
  ]);
  const diffRows =
    bodyRows -
    wrappedRowCount(
      summary,
      compact ? columns : confirmCardContentWidth(columns),
    );
  const maxDiffLines = compact
    ? Math.max(1, diffRows)
    : scrolledBodyLines({
        compactRows: 0,
        rows: diffRows,
        spaciousRows: 2 * DIFF_MARGIN_ROWS + DIFF_HINT_ROWS,
      });
  const compactDiffLayout =
    compact || maxDiffLines <= COMPACT_SCROLLABLE_CONTENT_ROWS;

  const diffLineCount = useMemo(
    () => wrappedDiffDisplayLines(hunks, diffWidth).length,
    [diffWidth, hunks],
  );
  const maxScrollOffset = compactAwareMaxScrollOffset({
    maxDisplayLines: maxDiffLines,
    totalLines: diffLineCount,
  });
  const initialScrollOffset = useMemo(
    () => initialDiffScrollOffset(hunks, diffWidth, maxDiffLines),
    [diffWidth, hunks, maxDiffLines],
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
    () => ({ availableRows, columns, feedbackExitCount, hunks, payload }),
    [availableRows, columns, feedbackExitCount, hunks, payload],
  );
  const { scrollOffset, scrollable: diffScrollable } = useScrollableOffset({
    // The rejection note owns ↑/↓ while it is open.
    active: !feedbackMode,
    initialOffset: initialScrollOffset,
    maxScrollOffset,
    pageRows: scrollPageRows({ maxDisplayLines: maxDiffLines }),
    resetKey: scrollResetKey,
  });

  return (
    <>
      <Text dimColor>{summary}</Text>
      <Box
        marginY={compactDiffLayout ? 0 : DIFF_MARGIN_ROWS}
        flexDirection="column"
      >
        <DiffView
          hunks={hunks}
          maxDisplayLines={maxDiffLines}
          scrollOffset={scrollOffset}
          width={diffWidth}
        />
      </Box>
      {diffScrollable && !compactDiffLayout && !feedbackMode ? (
        <ScrollHints action="scroll diff" />
      ) : null}
    </>
  );
}
