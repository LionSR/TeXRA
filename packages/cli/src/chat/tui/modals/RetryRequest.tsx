import { String as Str } from 'effect';
import { Text } from 'ink';

import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { COLOR_HINT, COLOR_WARNING } from '@cli/tui/ui/colors';
import { REQUEST_ACTIONS } from '@texra/shared/session/surfaceDecision';
import { modelFailureText } from '@ui/copy/modelAccess';
import {
  REQUEST_ASK,
  retryFailureDetails,
  RETRY_OWN_KEY_LABEL,
} from '@ui/copy/requestCards';
import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import { type RetryTuiRequest } from '../state/approvalQueue';

const RETRY_REQUEST_HIDDEN_NOUN = 'error row';

export function RetryRequest(
  props: RequestCardProps<RetryTuiRequest>,
): React.JSX.Element {
  const { data } = props.payload;
  const title = REQUEST_ASK.retry(data.model);
  // The failure's details follow it; the error scrolls when they outgrow
  // the card.
  const details = retryFailureDetails(data.failure);
  const failureText = modelFailureText(data.failure);
  const errorText =
    details === null ? failureText : `${failureText}\n\n${details}`;
  // The run decided the offer; the card only renders it.
  const canSwitchToPersonalKey = data.credentialSwitch !== null;
  // The modal only names the answers, as `REQUEST_ACTIONS` keys them. `y`
  // retries on the credentials the run already has; `approvalDecisionDelivery`
  // turns `k`, a retry on personal credentials, into the host's
  // `useOwnApiKey`, which asks for the key when none is stored and then runs
  // the retry on it.
  const guidanceText = canSwitchToPersonalKey
    ? 'Press k to use your own API key for this retry.'
    : undefined;

  return (
    <ConfirmCard
      availableRows={props.availableRows}
      color={COLOR_WARNING}
      title={title}
      kind="retry"
      extraActions={
        canSwitchToPersonalKey
          ? [
              {
                key: 'k',
                action: Str.uncapitalize(RETRY_OWN_KEY_LABEL),
                decision: REQUEST_ACTIONS.retry.k,
              },
            ]
          : []
      }
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth) => (
        <>
          <ScrollableModalText
            hiddenNoun={RETRY_REQUEST_HIDDEN_NOUN}
            // A provider stack trace can be arbitrarily tall: the error
            // scrolls in the rows the guidance leaves instead of pushing
            // retry/stop task past the live region's clip.
            rows={
              bodyRows -
              (guidanceText ? wrappedRowCount(guidanceText, bodyWidth) : 0)
            }
            scrollHint="scroll error"
            text={errorText}
            trimWrappedLeadingWhitespace
            width={bodyWidth}
          />
          {guidanceText ? <Text color={COLOR_HINT}>{guidanceText}</Text> : null}
        </>
      )}
    </ConfirmCard>
  );
}
