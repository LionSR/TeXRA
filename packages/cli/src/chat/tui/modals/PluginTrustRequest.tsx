import { Text, useWindowSize } from 'ink';

import { COLOR_WARNING } from '@cli/tui/ui/colors';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { confirmCardContentWidth } from '@cli/tui/ui/theme';

import type { SurfaceDecision } from '@texra/shared/session/surfaceDecision';
import { pluginTrustFacts, REQUEST_ASK } from '@ui/copy/requestCards';
import { ConfirmCard } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import type {
  ApprovalBypassKind,
  PluginTrustRequest as PluginTrustPayload,
} from '@texra-ai/worldline/schemas';

interface PluginTrustRequestProps {
  readonly availableRows: number;
  readonly payload: PluginTrustPayload;
  /** The run grant the request offers (`offeredGrant`): none when only a
   *  person answers it, as for native code. */
  readonly grant: ApprovalBypassKind | null;
  readonly onDecide: (decision: SurfaceDecision) => void;
}

/** Trusting an installed plugin: its name and version in the title, a
 *  warning line when it carries native code, where it is, then the whole
 *  review, scrollable. */
export function PluginTrustRequest(
  props: PluginTrustRequestProps,
): React.JSX.Element {
  const { columns } = useWindowSize();
  const { payload } = props;
  const width = confirmCardContentWidth(columns);
  const facts = pluginTrustFacts(payload);
  const title = `${REQUEST_ASK.pluginTrust} ${facts.plugin}`;
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      color={COLOR_WARNING}
      title={title}
      kind="pluginTrust"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows) => (
        <>
          {payload.native && (
            <Text color={TONE_PAINT.warning.color} wrap="truncate-end">
              {REQUEST_ASK.nativeCode}
            </Text>
          )}
          <Text dimColor wrap="truncate-end">
            {facts.location}
          </Text>
          <ScrollableModalText
            rows={bodyRows - (payload.native ? 2 : 1)}
            scrollHint="scroll review"
            text={payload.review.join('\n')}
            width={width}
          />
        </>
      )}
    </ConfirmCard>
  );
}
