import { Box, Text } from 'ink';

import { useLiveNowMs } from '@cli/tui/useLiveNowMs';
import { ToneLine } from '@cli/tui/ui/ToneLine';
import { type RunView } from '@texra-ai/worldline/schemas';
import { retryNotice } from '@ui/copy/modelRetry';

/** The line, and the command under it once a person can send the turn. */
export const retryNoticeRowCount = (run: RunView | undefined): number => {
  // Whether there is a notice does not depend on the time it is read at.
  if (run === undefined || retryNotice(run, 0) === undefined) return 0;
  return run.retrying === null && run.actions.includes('retry') ? 2 : 1;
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
      <ToneLine tone={notice.tone} text={notice.text} wrap="truncate-end" />
      {run.actions.includes('retry') && maxRows > 1 ? (
        <Text dimColor wrap="truncate-end">
          /retry to try again
        </Text>
      ) : null}
    </Box>
  );
}
