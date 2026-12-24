import { Box, Text } from 'ink';

import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import { LIST_BULLET } from '@cli/tui/ui/glyphs';
import type { RunView } from '@texra-ai/worldline/schemas';

/** The next steps to choose from, as the panel's rows, after a blank one that
 *  sets them apart from the answer. Each step is whole, since the person
 *  chooses by what it says. */
export const nextStepRows = (
  steps: RunView['suggestedFollowUps'],
  columns: number,
): string[] =>
  steps.length === 0
    ? []
    : [
        ' ',
        ...steps.flatMap((step) =>
          wrapAnsiToWidth(`  ${LIST_BULLET} ${step}`, columns - 2, true).split(
            '\n',
          ),
        ),
      ];

/** What to do next, above the input that steps through it. */
export function SuggestedFollowUpsPanel({
  rows,
}: {
  readonly rows: readonly string[];
}): React.JSX.Element {
  return (
    <Box flexDirection="column">
      {rows.map((row, index) => (
        <Text key={index}>{row}</Text>
      ))}
    </Box>
  );
}
