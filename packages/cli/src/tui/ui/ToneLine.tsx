// Third-party imports
import { Text, type TextProps } from 'ink';

// Local imports - shared formatting
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import type { RunTone } from '@ui/copy/runStatus';

/** What a `ToneLine` prints, for a caller that counts the rows it takes. */
export const toneLineText = (tone: RunTone, text: string): string =>
  `${TONE_PAINT[tone].marker} ${text}`;

/** A one-line notice in its tone's marker and colour (`✗ Token rejected`),
 *  so a form's error or warning line reads like every other status row.
 *  It wraps unless `wrap` says otherwise; a card that budgets it one row
 *  passes `truncate-end`. */
export function ToneLine(props: {
  readonly tone: RunTone;
  readonly text: string;
  readonly wrap?: TextProps['wrap'];
}): React.JSX.Element {
  return (
    <Text color={TONE_PAINT[props.tone].color} wrap={props.wrap}>
      {toneLineText(props.tone, props.text)}
    </Text>
  );
}
