// Conversation render boundary: static scrollback, live transcript, foreground
// surfaces, and what follows a failed call and the queued follow-ups above
// the footer, with the compact side panels below it.

// Third-party imports
import { Box } from 'ink';
import { useLayoutEffect, useMemo, type ReactNode } from 'react';

// Local imports - shared constants and schemas
import { type RunId, type RunView } from '@texra-ai/worldline/schemas';
import { clampModalWidth } from '@cli/tui/ui/theme';

// Local imports - conversation panes and layout
import { SLASH_PALETTE_ROWS } from '../commands/SlashPalette';
import { REVERSE_SEARCH_ROWS } from '../input/ReverseSearch';
import { ConversationPane } from './ConversationPane';
import { NextStepPanel, nextStepPanelRowCount } from './NextStepPanel';
import {
  QueuedFollowUpsPanel,
  queuedFollowUpPanelRowCount,
} from './QueuedFollowUpsPanel';
import { StaticConversationTranscript } from './StaticConversationTranscript';
import type { ChatScrollback } from './staticTranscriptRing';
import { SubagentList } from './SubagentList';
import {
  SuggestedFollowUpsPanel,
  suggestedFollowUpPanelRowCount,
} from './SuggestedFollowUpsPanel';
import {
  inputBarContentRows,
  reverseSearchOpen as reverseSearchOpenSignal,
  rootRunId as rootRunIdSignal,
  selectedRunId as selectedRunIdSignal,
  openChildList,
  slashPaletteOpen as slashPaletteOpenSignal,
  focusChildList,
} from '../state/cliState';
import {
  newestWaiting,
  suggestedFollowUps,
  visitedRun,
} from '../state/sessionRunState';
import { useRun } from '../state/sessionView';
import { useConversationRows } from '../state/transcript';
import { useSignal } from '../state/useSignal';

const STATUS_ROWS = 2;
const INPUT_BORDER_ROWS = 2;
const MIN_FOREGROUND_ROWS_WITH_TRANSCRIPT = 6;
const COMPACT_STATIC_TRANSCRIPT_MAX_ROWS = 14;
const COMPACT_LIVE_TRANSCRIPT_RESERVE_ROWS = 2;
const BOTTOM_PANEL_MAX_ROWS = 10;

/** A form or reader above the conversation and the space it can use. */
export interface ForegroundSurface {
  readonly maxRows: number | undefined;
  readonly render: (availableRows: number) => ReactNode;
}

interface ConversationRegionProps {
  readonly columns: number;
  readonly inputBarVisible: boolean;
  readonly footer: ReactNode;
  readonly rows: number;
  readonly scrollback: ChatScrollback;
  readonly foreground: ForegroundSurface | undefined;
  readonly onFocusSession: (runId: RunId) => void;
  readonly onKillRun: (run: RunView) => void;
}

export function ConversationRegion({
  columns,
  inputBarVisible,
  onFocusSession,
  onKillRun,
  footer,
  foreground,
  rows,
  scrollback,
}: ConversationRegionProps): React.JSX.Element {
  const foregroundOpen = foreground !== undefined;
  const activeRunId = useSignal(selectedRunIdSignal);
  const rootRunId = useSignal(rootRunIdSignal);
  const reverseSearchOpen = useSignal(reverseSearchOpenSignal);
  const slashPaletteOpen = useSignal(slashPaletteOpenSignal);
  const list = useSignal(openChildList);
  const childListFocused = list !== undefined;
  const activeRun = useRun(activeRunId);
  // Ink appends to the root's scrollback before the root id is known.
  // Keep its key stable when the id arrives. A visited run owns its own.
  const visitedId = useSignal(visitedRun)?.id;
  const revision = useSignal(scrollback.revision);
  const owner = visitedId ? `run:${visitedId}` : 'root';
  const historyId = visitedId ?? rootRunId ?? activeRunId;
  const history = useConversationRows(historyId);

  const queuedFollowUps = activeRun?.queuedFollowUps ?? [];
  const canTakeBack = useSignal(newestWaiting) !== undefined;
  const suggested = useSignal(suggestedFollowUps);
  // Multi-line drafts and their border stay above the two status rows.
  const inputRows = useSignal(inputBarContentRows);
  const footerRows =
    STATUS_ROWS + (inputBarVisible ? inputRows + INPUT_BORDER_ROWS : 0);
  const beforeNextStep = Math.max(0, rows - footerRows);
  const nextStepRows = foregroundOpen
    ? 0
    : Math.min(beforeNextStep, nextStepPanelRowCount(activeRun));
  const remaining = beforeNextStep - nextStepRows;
  const queuedFollowUpPanelRows = foregroundOpen
    ? 0
    : Math.min(remaining, queuedFollowUpPanelRowCount(queuedFollowUps));
  // The suggestions leave the live text its rows in a short terminal, and a
  // title alone is not worth one.
  const suggestedRows = foregroundOpen
    ? 0
    : Math.min(
        remaining -
          queuedFollowUpPanelRows -
          COMPACT_LIVE_TRANSCRIPT_RESERVE_ROWS,
        suggestedFollowUpPanelRowCount(suggested),
      );
  const suggestedPanelRows = suggestedRows > 1 ? suggestedRows : 0;
  const aboveQueue = remaining - queuedFollowUpPanelRows - suggestedPanelRows;
  // In a short terminal the root's scrollback leaves two rows for live text.
  // A foreground form keeps one transcript row when the terminal is tall enough.
  const staticTranscriptRows =
    visitedId !== undefined ||
    foregroundOpen ||
    rows > COMPACT_STATIC_TRANSCRIPT_MAX_ROWS
      ? undefined
      : Math.max(0, aboveQueue - COMPACT_LIVE_TRANSCRIPT_RESERVE_ROWS);
  const middleRows = Math.max(
    0,
    aboveQueue -
      (staticTranscriptRows ?? 0) -
      (slashPaletteOpen ? SLASH_PALETTE_ROWS : 0) -
      (reverseSearchOpen ? REVERSE_SEARCH_ROWS : 0),
  );
  const transcriptRows = !foregroundOpen
    ? middleRows
    : middleRows >= MIN_FOREGROUND_ROWS_WITH_TRANSCRIPT
      ? 1
      : 0;
  const foregroundRows = Math.min(
    middleRows - transcriptRows,
    Math.max(1, foreground?.maxRows ?? middleRows),
  );
  const transcriptWidth = clampModalWidth(columns);
  // Keep the last transcript row. The focused list can take the rest, with a
  // blank separator above.
  const room = transcriptRows - 1;
  const requested = list?.items.length ?? 0;
  const panelRows =
    !foregroundOpen && requested > 0 && room >= 2
      ? Math.min(BOTTOM_PANEL_MAX_ROWS, requested + 1, room)
      : 0;
  const liveRows = transcriptRows - panelRows;
  const separateLive = liveRows > 0 && activeRunId !== historyId;
  const liveTranscript = useConversationRows(
    separateLive ? activeRunId : undefined,
  );
  // The list's rows are a layout fact: a focused list the layout leaves no
  // row for hands the keys back to the input.
  useLayoutEffect(() => {
    if (childListFocused && !foregroundOpen && panelRows === 0) {
      focusChildList(false);
    }
  }, [panelRows, foregroundOpen, childListFocused]);
  const foregroundSurface = useMemo(
    () => foreground?.render(foregroundRows),
    [foreground, foregroundRows],
  );

  return (
    <>
      <StaticConversationTranscript
        maxRows={staticTranscriptRows}
        key={`${revision}:${owner}`}
        processFacts={scrollback.processFacts}
        scrollbackRunId={historyId}
        transcript={history}
        width={transcriptWidth}
      />
      <Box flexDirection="column">
        <Box flexDirection="column" overflowY="hidden">
          {liveRows > 0 ? (
            <ConversationPane
              width={transcriptWidth}
              maxRows={liveRows}
              transcript={separateLive ? liveTranscript : history}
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
        {activeRun && nextStepRows > 0 ? (
          <NextStepPanel run={activeRun} maxRows={nextStepRows} />
        ) : null}
        {queuedFollowUpPanelRows > 0 ? (
          <QueuedFollowUpsPanel
            maxRows={queuedFollowUpPanelRows}
            canTakeBack={canTakeBack}
            followUps={queuedFollowUps}
          />
        ) : null}
        {suggestedPanelRows > 0 ? (
          <SuggestedFollowUpsPanel
            maxRows={suggestedPanelRows}
            messages={suggested}
          />
        ) : null}
        {footer}
        {list && panelRows > 0 ? (
          <Box flexDirection="column" overflowY="hidden">
            <SubagentList
              contentRows={panelRows - 1}
              onCancel={() => focusChildList(false)}
              onFocusRun={onFocusSession}
              onKillRun={onKillRun}
              list={list}
              activeRunId={activeRunId}
            />
          </Box>
        ) : null}
      </Box>
    </>
  );
}
