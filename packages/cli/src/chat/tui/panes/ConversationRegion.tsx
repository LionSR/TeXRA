// Conversation render boundary: static scrollback, live transcript, foreground
// surfaces, and queued follow-ups above the footer, with the compact side
// panels below it.

// Third-party imports
import { Number as Num } from 'effect';
import { Box } from 'ink';
import { useLayoutEffect, useMemo, type ReactNode } from 'react';

// Local imports - shared constants and schemas
import { runViewOf, planOf, type RunId } from '@texra-ai/worldline/schemas';
import { clampModalWidth } from '@cli/tui/ui/theme';

// Local imports - conversation panes and layout
import {
  allocateConversationPanelRows,
  allocateMiddleRows,
  PINNED_CHROME_ROWS,
  staticTranscriptRowBudget,
} from '../appLayout';
import { ConversationPane } from './ConversationPane';
import {
  QueuedFollowUpsPanel,
  queuedFollowUpPanelRowCount,
} from './QueuedFollowUpsPanel';
import { StaticConversationTranscript } from './StaticConversationTranscript';
import type { ChatScrollback } from './staticTranscriptRing';
import { SubagentList } from './SubagentList';
import { PlanPanel } from './PlanPanel';
import {
  inputBarContentRows,
  reverseSearchOpen as reverseSearchOpenSignal,
  rootRunId as rootRunIdSignal,
  selectedRunId as selectedRunIdSignal,
  sessionListRows,
  slashPaletteOpen as slashPaletteOpenSignal,
  childListFocused as childListFocusedSignal,
  focusChildList,
} from '../state/cliState';
import { sessionView } from '../state/sessionView';
import { conversationRows, notices } from '../state/transcript';
import { useSignal } from '../state/useSignal';
import type { ForegroundSurfaceKind } from '../appInteractionPolicy';

// Cap the bottom subagent/plan panels so they never crowd out the
// conversation, even though they now render below the input bar.
const BOTTOM_PANEL_MAX_ROWS = 10;
/** The App-owned facts: its layout decisions. Everything else the region
 *  reads from its signals. */
interface ConversationRegionSnapshot {
  readonly foregroundMaxRows: number | undefined;
  readonly foregroundKind: ForegroundSurfaceKind | undefined;
}

interface ConversationRegionProps {
  readonly columns: number;
  readonly inputBarVisible: boolean;
  readonly renderForegroundSurface: (availableRows: number) => ReactNode;
  readonly footer: ReactNode;
  readonly rows: number;
  readonly scrollback: ChatScrollback;
  readonly snapshot: ConversationRegionSnapshot;
  readonly onFocusSession: (runId: RunId) => void;
  readonly onKillRun: (runId: RunId) => void;
}

export function ConversationRegion({
  columns,
  inputBarVisible,
  onFocusSession,
  onKillRun,
  footer,
  renderForegroundSurface,
  rows,
  scrollback,
  snapshot,
}: ConversationRegionProps): React.JSX.Element {
  const foregroundOpen = snapshot.foregroundKind !== undefined;
  const activeRunId = useSignal(selectedRunIdSignal);
  const rootRunId = useSignal(rootRunIdSignal);
  const reverseSearchOpen = useSignal(reverseSearchOpenSignal);
  const slashPaletteOpen = useSignal(slashPaletteOpenSignal);
  const sessionRows = useSignal(sessionListRows);
  const view = useSignal(sessionView());
  const childListFocused = useSignal(childListFocusedSignal);
  const activeRun = runViewOf(view, activeRunId);
  // Ink appends to the root's scrollback before the root id is known.
  // Keep its key stable when the id arrives. A focused child owns its own.
  const scopedTranscript = activeRun?.parentId != null;
  const revision = useSignal(scrollback.revision);
  const owner = scopedTranscript ? `run:${activeRunId}` : 'root';
  const historyId = scopedTranscript ? activeRunId : (rootRunId ?? activeRunId);
  const historyRun =
    historyId === activeRunId ? activeRun : runViewOf(view, historyId);
  const allNotices = useSignal(notices);
  const history = useMemo(
    () => conversationRows(historyRun, allNotices, historyId),
    [historyRun, allNotices, historyId],
  );

  const activePlan = activeRun ? planOf(activeRun) : null;
  const queuedFollowUps = activeRun?.queuedFollowUps ?? [];
  const queuedFollowUpPanelWanted =
    !foregroundOpen && queuedFollowUps.length > 0;
  // InputBar publishes the live content height so multi-line drafts shrink
  // the transcript instead of pushing pinned chrome off-screen.
  const inputRows =
    PINNED_CHROME_ROWS.inputBorder + useSignal(inputBarContentRows);
  const footerRows =
    PINNED_CHROME_ROWS.status + (inputBarVisible ? inputRows : 0);
  const requestedQueuedFollowUpPanelRows = queuedFollowUpPanelWanted
    ? queuedFollowUpPanelRowCount(queuedFollowUps)
    : 0;
  const queuedFollowUpPanelRows = queuedFollowUpPanelWanted
    ? Num.clamp(requestedQueuedFollowUpPanelRows, {
        minimum: 0,
        maximum: Math.max(0, rows - footerRows),
      })
    : 0;
  const queuedFollowUpPanelVisible = queuedFollowUpPanelRows > 0;
  const aboveFooterRows = queuedFollowUpPanelRows;
  const staticTranscriptRows = scopedTranscript
    ? undefined
    : staticTranscriptRowBudget({
        footerRows,
        foregroundOpen,
        queuedFollowUpPanelRows: aboveFooterRows,
        rows,
      });
  const transcriptWidth = clampModalWidth(columns);
  const { foregroundRows, transcriptRows } = allocateMiddleRows({
    footerRows,
    foregroundMaxRows: snapshot.foregroundMaxRows,
    foregroundOpen,
    queuedFollowUpPanelRows: aboveFooterRows,
    reverseSearchOpen,
    rows,
    slashPaletteOpen,
    staticTranscriptRows: staticTranscriptRows ?? 0,
  });
  // One bottom panel at a time in the same vertical column: the child list
  // while it has focus, otherwise the plan panel's one summary row.
  const planContentRows =
    activePlan !== null && !foregroundOpen && !childListFocused ? 1 : 0;
  const {
    conversationRows: liveRows,
    sessionPanelRows: subagentRows,
    planRows,
  } = allocateConversationPanelRows({
    maxRows: BOTTOM_PANEL_MAX_ROWS,
    sessionCount: foregroundOpen ? 0 : sessionRows.length,
    childListFocused,
    planContentRows,
    transcriptRows,
  });
  const separateLive = liveRows > 0 && activeRunId !== historyId;
  const liveTranscript = useMemo(
    () =>
      separateLive
        ? conversationRows(activeRun, allNotices, activeRunId)
        : undefined,
    [separateLive, activeRun, allNotices, activeRunId],
  );
  const bottomPanelRows = subagentRows + planRows;
  const childListVisible = subagentRows > 0;
  // The list's rows are a layout fact: a focused list the layout leaves no
  // row for hands the keys back to the input.
  useLayoutEffect(() => {
    if (childListFocused && !foregroundOpen && !childListVisible) {
      focusChildList(false);
    }
  }, [childListVisible, foregroundOpen, childListFocused]);
  // Text fragments update this pane through sessionView(). The parent
  // follows the listing, so its render function stays put between commits.
  const foregroundSurface = useMemo(
    () => renderForegroundSurface(foregroundRows),
    [renderForegroundSurface, foregroundRows],
  );

  return (
    <>
      <StaticConversationTranscript
        maxRows={staticTranscriptRows}
        key={`${revision}:${owner}`}
        processFacts={scrollback.processFacts}
        scrollbackRunId={historyId}
        transcript={history}
        view={view}
        width={transcriptWidth}
      />
      <Box flexDirection="column">
        <Box flexDirection="column" overflowY="hidden">
          {liveRows > 0 ? (
            <ConversationPane
              width={transcriptWidth}
              maxRows={liveRows}
              transcript={liveTranscript ?? history}
            />
          ) : null}
          {foregroundSurface ? (
            // Cap the modal area at its row budget but size to the surface's
            // actual content. Each foreground surface already windows itself
            // to the budget, so a fixed height leaves dead rows below it.
            <Box
              flexDirection="column"
              maxHeight={foregroundRows}
              alignItems="flex-start"
              overflowY="hidden"
            >
              {foregroundSurface}
            </Box>
          ) : null}
        </Box>
        {queuedFollowUpPanelVisible ? (
          <QueuedFollowUpsPanel
            maxRows={queuedFollowUpPanelRows}
            followUps={queuedFollowUps}
            width={columns}
          />
        ) : null}
        {footer}
        {bottomPanelRows > 0 ? (
          <Box flexDirection="column" overflowY="hidden">
            <SubagentList
              keyboardActive={childListFocused && childListVisible}
              maxRows={subagentRows}
              onCancel={() => focusChildList(false)}
              onFocusRun={onFocusSession}
              onKillRun={onKillRun}
              rows={sessionRows}
              activeRunId={activeRunId}
            />
            <PlanPanel maxRows={planRows} plan={activePlan} />
          </Box>
        ) : null}
      </Box>
    </>
  );
}
