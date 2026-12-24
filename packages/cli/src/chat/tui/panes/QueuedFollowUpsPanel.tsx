import { Box, Text } from 'ink';

import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import { hiddenRowsText } from '@cli/tui/overflowText';
import { keyHintSpans } from '@cli/tui/ui/KeyHints';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import {
  FACT_SEPARATOR,
  type QueuedMessage,
} from '@texra-ai/worldline/schemas';
import {
  queuedMessageLine,
  queuedMessagesTitle,
} from '@ui/copy/queuedMessages';

const QUEUED_FOLLOW_UP_PANEL_MAX_ROWS = 3;

export function queuedFollowUpPanelRowCount(
  followUps: readonly QueuedMessage[],
): number {
  if (followUps.length === 0) return 0;
  return Math.min(QUEUED_FOLLOW_UP_PANEL_MAX_ROWS, followUps.length + 1);
}

/**
 * The queued messages under a title, `maxRows` rows in all. Each row is one
 * line that Ink cuts at the box's edge; when the messages outnumber the rows,
 * the last row counts the hidden ones.
 */
export function QueuedFollowUpsPanel({
  maxRows,
  canTakeBack,
  followUps,
}: {
  readonly maxRows: number;
  /** ↑ in the empty input brings the newest one back. */
  readonly canTakeBack: boolean;
  readonly followUps: readonly QueuedMessage[];
}): React.JSX.Element | null {
  if (followUps.length === 0 || maxRows <= 0) return null;
  const messageSlots = maxRows - 1;
  const shown =
    followUps.length > messageSlots
      ? Math.max(0, messageSlots - 1)
      : followUps.length;
  const hidden = followUps.length - shown;

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text color={TONE_PAINT.warning.color} wrap="truncate-end">
        {queuedMessagesTitle(followUps.length)}
        {canTakeBack && (
          <Text dimColor>
            {FACT_SEPARATOR}
            {keyHintSpans([{ key: '↑', action: 'edit the last' }])}
          </Text>
        )}
      </Text>
      {followUps.slice(0, shown).map((message, index) => (
        <Text key={message.followUpId} wrap="truncate-end">
          {`${index + 1}. ${safeTerminalText(queuedMessageLine(message))}`}
        </Text>
      ))}
      {messageSlots > 0 && hidden > 0 ? (
        <Text dimColor wrap="truncate-end">
          {hiddenRowsText(hidden, 'queued message')}
        </Text>
      ) : null}
    </Box>
  );
}
