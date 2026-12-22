import { Box, Text } from 'ink';

import { useLiveNowMs } from '@cli/tui/useLiveNowMs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { type RunView } from '@texra-ai/worldline/schemas';
import { retryNotice } from '@ui/copy/modelRetry';

const isFailed = (run: RunView): boolean =>
  run.standing.kind === 'waiting' && run.standing.failed !== undefined;

/** The line, and the command under it once a person can send the turn. */
export const retryNoticeRowCount = (run: RunView | undefined): number => {
  if (run === undefined) return 0;
  if (run.retrying !== null) return 1;
  if (!isFailed(run)) return 0;
  return run.actions.includes('retry') ? 2 : 1;
};

/** What happens next after a failed model call, above the input: the retry
 *  the agent makes by itself, counted down, or the command that sends the
 *  turn again. */
export function RetryNoticePanel({
  run,
  maxRows,
}: {
  readonly run: RunView;
  readonly maxRows: number;
}): React.JSX.Element | null {
  const now = useLiveNowMs(true, run.retrying?.at);
  const notice = retryNotice(run, now);
  if (notice === undefined) return null;
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text color={TONE_PAINT[notice.tone].color} wrap="truncate-end">
        {notice.text}
      </Text>
      {isFailed(run) && maxRows > 1 ? (
        <Text dimColor wrap="truncate-end">
          /retry to try again
        </Text>
      ) : null}
    </Box>
  );
}
