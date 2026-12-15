import { Text } from 'ink';

import { visibleControlText } from '@cli/runtime/terminal/terminalText';
import { COLOR_WARNING } from '@cli/tui/ui/colors';

import { REQUEST_ASK, WORKING_DIRECTORY_LABEL } from '@ui/copy/requestCards';
import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import type { RequestPayload } from '@texra-ai/worldline/schemas';

export function BashRequest(
  props: RequestCardProps<Extract<RequestPayload, { kind: 'bash' }>['data']>,
): React.JSX.Element {
  const cwd = props.payload.cwd?.trim();
  const cwdLine = cwd ? `${WORKING_DIRECTORY_LABEL}: ${cwd}` : undefined;

  return (
    <ConfirmCard
      availableRows={props.availableRows}
      color={COLOR_WARNING}
      title={REQUEST_ASK.command}
      kind="bash"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => (
        <>
          {cwdLine && (
            <Text dimColor wrap="truncate-end">
              {cwdLine}
            </Text>
          )}
          <ScrollableModalText
            firstLinePrefix="$ "
            continuationPrefix="  "
            marginWhenSpacious={!cwdLine && !compact}
            rows={bodyRows - (cwdLine ? 1 : 0)}
            scrollHint="scroll command"
            showScrollHints={!compact}
            // Ink removes cursor and erase sequences and prints an OSC
            // sequence, which hides the part of the command inside it.
            text={visibleControlText(props.payload.command)}
            width={bodyWidth}
          />
        </>
      )}
    </ConfirmCard>
  );
}
