// Masked provider-key entry, for `/key` and `/config`.

import { Text } from 'ink';

import { apiKeyEnvName, type ApiKeyProviderId } from '@texra-ai/llm';
import { PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import { planCreditsHint } from '@ui/copy/modelAccess';

import { TextEntryForm } from './_shared/TextEntryForm';

interface ApiKeyEntryFormProps {
  readonly provider: ApiKeyProviderId;
  /** The provider's name and key page on the platform its region toggle
   *  picks: a key from one region does not work on the other. */
  readonly displayName: string;
  readonly keyUrl: string | undefined;
  /** Optional error from a failed save, shown so the user can retry in place. */
  readonly error?: string;
  /** Whether a save is in flight (input stays mounted but a hint shows). */
  readonly saving?: boolean;
  readonly onSubmit: (key: string) => void;
  readonly onCancel: () => void;
}

export function ApiKeyEntryForm(
  props: ApiKeyEntryFormProps,
): React.JSX.Element {
  const { displayName: label, keyUrl } = props;
  const planCredits = planCreditsHint(props.provider);

  return (
    <TextEntryForm
      title={PROVIDER_KEY_COPY.add}
      helper={
        <>
          <Text dimColor>Provider: {label}</Text>
          {keyUrl ? <Text dimColor>Get a key: {keyUrl}</Text> : null}
          {planCredits ? (
            <Text dimColor>
              {planCredits.hint} {planCredits.docUrl}
            </Text>
          ) : null}
        </>
      }
      placeholder="Enter your API key (hidden)"
      hint={
        <>
          Stored in TeXRA secrets on Enter — or set{' '}
          {apiKeyEnvName(props.provider)} in your environment.
        </>
      }
      {...props}
    />
  );
}
