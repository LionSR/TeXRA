import { Box, Text } from 'ink';

import { hiddenRowsText } from '@cli/tui/overflowText';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import {
  collapseWhitespace,
  FACT_SEPARATOR,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { queuedMessagesTitle, queuedSender } from '@ui/copy/queuedMessages';

const QUEUED_FOLLOW_UP_PANEL_MAX_ROWS = 3;

type QueuedFollowUps = RunView['queuedFollowUps'];

export function queuedFollowUpPanelRowCount(
  followUps: QueuedFollowUps,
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
  readonly followUps: QueuedFollowUps;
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
          <Text dimColor>{`${FACT_SEPARATOR}↑ to edit the last`}</Text>
        )}
      </Text>
      {followUps.slice(0, shown).map(({ followUpId, text, from }, index) => (
        // A line break in the message would take a second row.
        <Text key={followUpId} wrap="truncate-end">
          {`${index + 1}. ${from === undefined ? '' : `${queuedSender(from)} `}${collapseWhitespace(text)}`}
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
