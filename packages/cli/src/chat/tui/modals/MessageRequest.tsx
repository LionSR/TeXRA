import { Text } from 'ink';

import { visibleControlText } from '@cli/runtime/terminal/terminalText';

import { messageRecipientLines, REQUEST_ASK } from '@ui/copy/requestCards';
import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import type { MessageRequest as MessagePayload } from '@texra-ai/worldline/schemas';

/** A message to another project: who it goes to, that its answer comes
 *  back, then the message, scrollable. */
export function MessageRequest(
  props: RequestCardProps<MessagePayload>,
): React.JSX.Element {
  const { payload } = props;
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={REQUEST_ASK.message}
      kind="message"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => (
        <>
          {messageRecipientLines(payload).map((line) => (
            <Text key={line} dimColor wrap="truncate-middle">
              {visibleControlText(line)}
            </Text>
          ))}
          <Text dimColor wrap="truncate-end">
            {REQUEST_ASK.messageAnswer}
          </Text>
          <ScrollableModalText
            marginWhenSpacious={!compact}
            rows={bodyRows - 3}
            scrollHint="scroll message"
            showScrollHints={!compact}
            text={visibleControlText(payload.message)}
            width={bodyWidth}
          />
        </>
      )}
    </ConfirmCard>
  );
}
