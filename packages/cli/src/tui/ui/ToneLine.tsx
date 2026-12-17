// Third-party imports
import { Text } from 'ink';

// Local imports - shared formatting
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import type { RunTone } from '@ui/copy/runStatus';

/** What a `ToneLine` prints, for a caller that counts the rows it takes. */
export const toneLineText = (tone: RunTone, text: string): string =>
  `${TONE_PAINT[tone].marker} ${text}`;

/** A one-line notice in its tone's marker and colour (`✗ Token rejected`),
 *  so a form's error or warning line reads like every other status row. */
export function ToneLine(props: {
  readonly tone: RunTone;
  readonly text: string;
}): React.JSX.Element {
  return (
    <Text color={TONE_PAINT[props.tone].color}>
      {toneLineText(props.tone, props.text)}
    </Text>
  );
}
