// Shared scaffolding for y/n approval modals — bordered frame, colored
// title, padded body slot, key handling, and KeyHints footer. The card owns
// the rows and columns its own chrome takes and hands its body the rest.

import {
  type ApprovalBypassKind,
  FACT_SEPARATOR,
} from '@texra-ai/worldline/schemas';
import { createContext, useState } from 'react';
import { Box, Text, useInput, useWindowSize } from 'ink';

import { wrappedRowCount } from '@cli/tui/ansiWrap';
import {
  BORDERED_PANEL_CHROME_COLUMNS,
  BorderedPanel,
  borderedPanelChromeRows,
} from '@cli/tui/ui/BorderedPanel';
import { KeyHints, keyHintSpans, type KeyHint } from '@cli/tui/ui/KeyHints';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { clampModalWidth, confirmCardContentWidth } from '@cli/tui/ui/theme';
import { useLiveNowMs } from '@cli/tui/useLiveNowMs';
import {
  declineDecision,
  type SurfaceDecision,
} from '@texra/shared/session/surfaceDecision';
import {
  confirmCardCompactChromeRows,
  confirmCardCompactHintLayout,
  confirmCardFeedbackHints,
  confirmCardKeyDecision,
  confirmCardKeyHintsForWidth,
  confirmCardKeyRows,
  confirmCardPulsedTitle,
  isCompactConfirmCard,
  type ConfirmCardHintOptions,
  type ConfirmCardKeyRow,
} from './ConfirmCardState';
import { REJECTION_NOTE_PROMPT } from '@ui/copy/requestCards';
import { runStatusLook } from '@ui/copy/runStatus';
import { PROMPT_PREFIX_COLUMNS, PromptInput } from '../input/TextInput';

const FEEDBACK_MARGIN_ROWS = 1;

/** Every request card's frame colour, whatever it asks: the tone of the
 *  status a request puts its run in, "Waiting on you", as the web cards
 *  wear one frame for every kind. */
export const REQUEST_CARD_COLOR =
  TONE_PAINT[runStatusLook('waitingOnUser').tone].color;

/** True while the enclosing card's rejection note owns the keyboard, so a
 *  scrollable body releases ↑/↓. The card is the one owner of this state. */
export const ConfirmCardFeedback = createContext(false);

/** What every request card takes from the modal that shows it
 *  ({@link ApprovalModal}). */
export interface RequestCardProps<P> {
  readonly availableRows: number;
  readonly payload: P;
  /** The run grant the request offers (`offeredGrant`): the one that
   *  answers it, none when only a person answers it. */
  readonly grant: ApprovalBypassKind | null;
  /** Land the user's decision on the request. */
  readonly onDecide: (decision: SurfaceDecision) => void;
}

interface ConfirmCardProps extends ConfirmCardHintOptions<ConfirmCardKeyRow> {
  /** Rows granted to the whole card. */
  readonly availableRows: number;
  readonly title: string;
  /** The card's body, given the rows its title, border, key hints and open
   *  rejection note leave, the columns its border leaves, and whether the
   *  card is compact (`isCompactConfirmCard`), so it draws no margins or
   *  scroll hints. */
  readonly children: (
    bodyRows: number,
    bodyWidth: number,
    compact: boolean,
  ) => React.ReactNode;
  readonly onDecide: (decision: SurfaceDecision) => void;
}

export function ConfirmCard({
  availableRows,
  title,
  children,
  onDecide,
  ...keyOptions
}: ConfirmCardProps): React.JSX.Element {
  const [feedbackMode, setFeedbackMode] = useState(false);
  const [feedback, setFeedback] = useState('');
  const { columns } = useWindowSize();
  // A pending approval always needs the user's eyes on it — pulse the title
  // at 1 Hz off the shared clock (same pattern as LoadingIndicator and the
  // status bar's running marker) instead of a static line, so it's harder to
  // miss.
  const now = useLiveNowMs(true);
  const pulsedTitle = confirmCardPulsedTitle(now, title);
  const keyRows = confirmCardKeyRows(keyOptions);
  const compact = isCompactConfirmCard(availableRows);

  function feedbackInput(marginTop: number): React.JSX.Element {
    return (
      <PromptInput
        marginTop={marginTop}
        value={feedback}
        placeholder={REJECTION_NOTE_PROMPT}
        onChange={setFeedback}
        onEscape={() => {
          setFeedbackMode(false);
          setFeedback('');
        }}
        onSubmit={(value) =>
          onDecide(declineDecision(keyOptions.kind, value.trim()))
        }
      />
    );
  }

  useInput(
    (input, key) => {
      const decision = confirmCardKeyDecision(
        input,
        key,
        keyOptions.kind,
        keyRows,
      );
      if (decision === 'feedback') setFeedbackMode(true);
      else if (decision) onDecide(decision);
    },
    { isActive: !feedbackMode },
  );

  const compactHintLayout =
    compact && !feedbackMode
      ? confirmCardCompactHintLayout({ ...keyOptions, title, columns })
      : undefined;
  let hints: readonly KeyHint[];
  if (feedbackMode) {
    hints = confirmCardFeedbackHints();
  } else if (compactHintLayout) {
    hints = compactHintLayout.hints;
  } else {
    hints = confirmCardKeyHintsForWidth({
      ...keyOptions,
      maxColumns: Math.max(0, columns - BORDERED_PANEL_CHROME_COLUMNS),
    });
  }
  const stackCompactHints = compactHintLayout?.stacked ?? false;

  // A compact card is its title row (and a stacked hint row) over the body,
  // which the rejection note replaces; a bordered one adds the border, the
  // wrapped title, the footer and, while open, the note under the body.
  // A compact card has no border, so its body has every column.
  const bodyWidth = compact
    ? clampModalWidth(columns)
    : confirmCardContentWidth(columns);
  const bodyRows = compact
    ? availableRows -
      confirmCardCompactChromeRows({ ...keyOptions, title, columns })
    : availableRows -
      borderedPanelChromeRows(1) -
      wrappedRowCount(pulsedTitle, bodyWidth) -
      (feedbackMode ? feedbackRows(columns, feedback) : 0);
  return (
    <ConfirmCardFeedback value={feedbackMode}>
      {compact ? (
        <Box flexDirection="column">
          {stackCompactHints ? (
            <>
              <Text bold color={REQUEST_CARD_COLOR} wrap="truncate-end">
                {pulsedTitle}
              </Text>
              <KeyHints hints={hints} />
            </>
          ) : (
            <Text bold color={REQUEST_CARD_COLOR} wrap="truncate-end">
              {pulsedTitle}
              <Text dimColor>{FACT_SEPARATOR}</Text>
              <Text dimColor>{keyHintSpans(hints)}</Text>
            </Text>
          )}
          {feedbackMode
            ? feedbackInput(0)
            : children(bodyRows, bodyWidth, compact)}
        </Box>
      ) : (
        <BorderedPanel
          borderStyle="double"
          color={REQUEST_CARD_COLOR}
          title={pulsedTitle}
          footer={<KeyHints hints={hints} />}
        >
          {children(bodyRows, bodyWidth, compact)}
          {feedbackMode ? feedbackInput(FEEDBACK_MARGIN_ROWS) : null}
        </BorderedPanel>
      )}
    </ConfirmCardFeedback>
  );
}

/** Rows the open rejection note takes: its blank margin plus the wrapped
 *  height of what it shows (the typed note, or the prompt while empty). */
function feedbackRows(columns: number, value: string): number {
  const text = value.length > 0 ? value : REJECTION_NOTE_PROMPT;
  const width = columns - BORDERED_PANEL_CHROME_COLUMNS - PROMPT_PREFIX_COLUMNS;
  return FEEDBACK_MARGIN_ROWS + wrappedRowCount(text, width);
}
