import { Text } from 'ink';

import { ToneLine } from '@cli/tui/ui/ToneLine';

import {
  pluginTrustAsk,
  pluginTrustFacts,
  REQUEST_ASK,
} from '@ui/copy/requestCards';
import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import type { PluginTrustRequest as PluginTrustPayload } from '@texra-ai/worldline/schemas';

/** Trusting an installed plugin: its name and version in the title, a
 *  warning line when it carries native code, where it is, then the whole
 *  review, scrollable. */
export function PluginTrustRequest(
  props: RequestCardProps<PluginTrustPayload> & { readonly noNote?: boolean },
): React.JSX.Element {
  const { payload } = props;
  const facts = pluginTrustFacts(payload);
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={pluginTrustAsk(payload)}
      kind="pluginTrust"
      grant={props.grant}
      noNote={props.noNote}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => (
        <>
          {payload.native && (
            <ToneLine
              tone="warning"
              text={REQUEST_ASK.nativeCode}
              wrap="truncate-end"
            />
          )}
          <Text dimColor wrap="truncate-end">
            {facts.location}
          </Text>
          <ScrollableModalText
            marginWhenSpacious={!compact}
            rows={bodyRows - (payload.native ? 2 : 1)}
            scrollHint="scroll review"
            showScrollHints={!compact}
            text={payload.review.join('\n')}
            width={bodyWidth}
          />
        </>
      )}
    </ConfirmCard>
  );
}
