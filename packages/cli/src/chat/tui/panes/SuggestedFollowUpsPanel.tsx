import { Box, Text } from 'ink';

import { COLOR_HINT } from '@cli/tui/ui/colors';
import { FACT_SEPARATOR, type RunView } from '@texra-ai/worldline/schemas';
import { SUGGESTED_MESSAGES_TITLE } from '@ui/copy/suggestedMessages';

type SuggestedFollowUps = RunView['suggestedFollowUps'];

export const suggestedFollowUpPanelRowCount = (
  messages: SuggestedFollowUps,
): number => (messages.length === 0 ? 0 : messages.length + 1);

/** The messages the agent expects next under a title, one line each, cut to
 *  `maxRows` rows in all: the likeliest come first. */
export function SuggestedFollowUpsPanel({
  maxRows,
  messages,
}: {
  readonly maxRows: number;
  readonly messages: SuggestedFollowUps;
}): React.JSX.Element {
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text color={COLOR_HINT} wrap="truncate-end">
        {`${SUGGESTED_MESSAGES_TITLE}${FACT_SEPARATOR}↓ to use one`}
      </Text>
      {messages.slice(0, maxRows - 1).map((message) => (
        <Text key={message} dimColor wrap="truncate-end">
          {message}
        </Text>
      ))}
    </Box>
  );
}
