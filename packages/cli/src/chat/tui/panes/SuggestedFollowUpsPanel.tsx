import { Box, Text } from 'ink';

import type { RunView } from '@texra-ai/worldline/schemas';

type SuggestedFollowUps = RunView['suggestedFollowUps'];

/** The likeliest message stands in the empty input, so one takes no row. */
export const suggestedFollowUpPanelRowCount = (
  messages: SuggestedFollowUps,
): number => Math.max(0, messages.length - 1);

/** The messages the agent expects next after the likeliest, one line each,
 *  behind the key that steps through them. */
export function SuggestedFollowUpsPanel({
  maxRows,
  messages,
}: {
  readonly maxRows: number;
  readonly messages: SuggestedFollowUps;
}): React.JSX.Element {
  return (
    <Box flexDirection="column" paddingX={2}>
      {messages.slice(1, maxRows + 1).map((message) => (
        <Text key={message} dimColor wrap="truncate-end">
          {`↓ ${message}`}
        </Text>
      ))}
    </Box>
  );
}
