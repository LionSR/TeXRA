import { visibleControlText } from '@cli/runtime/terminal/terminalText';

import { toolCallFacts } from '@ui/copy/requestCards';
import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import type { ToolCallRequest as ToolCallPayload } from '@texra-ai/worldline/schemas';

/** One call of a tool that is not the shell: the tool's name in the title,
 *  then its whole input, scrollable. */
export function ToolCallRequest(
  props: RequestCardProps<ToolCallPayload>,
): React.JSX.Element {
  const { ask, input } = toolCallFacts(props.payload);
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={visibleControlText(ask)}
      kind="toolCall"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => (
        <ScrollableModalText
          marginWhenSpacious={!compact}
          rows={bodyRows}
          scrollHint="scroll input"
          showScrollHints={!compact}
          text={visibleControlText(input)}
          width={bodyWidth}
        />
      )}
    </ConfirmCard>
  );
}
