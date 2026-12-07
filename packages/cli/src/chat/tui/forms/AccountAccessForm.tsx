import { Box, Text } from 'ink';

import { SUBSCRIPTION_AUTH_PROVIDERS } from '@texra-ai/worldline/schemas';
import { loadCliModelAccessOverview } from '@cli/chat/tui/apiStatus';
import type {
  CliLogoutTarget,
  CliLoginSlashArgs,
} from '@cli/runtime/models/loginOptions';
import {
  buildCliAccountAccessRows,
  buildCliModelAccessItems,
  CLI_ACCOUNT_ACCESS_DESCRIPTION,
  type CliModelAccessItemsInput,
  type CliModelAccessSelection,
} from '@cli/runtime/models/modelAccessRoute';

import type { SelectItem } from '@cli/tui/ui/Select';
import { LoadingIndicator } from '@cli/tui/ui/LoadingIndicator';
import type { SubscriptionProviderId } from '@texra/controllers/modelAccess/subscriptionProviders';
import { PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import { OWN_API_KEYS } from '@ui/copy/modelAccess';
import {
  DEVICE_CODE_DESCRIPTION,
  SUBSCRIPTION_AUTH_COPY,
} from '@ui/copy/accountAuth';
import {
  ONBOARDING_CARD_TITLE,
  ONBOARDING_CHOICE_API_KEY,
} from '@ui/copy/onboarding';
import { ListForm } from './_shared/ListForm';
import { useAsyncResource } from './_shared/useAsyncListForm';
import { useChatProcess } from '../chatProcess';

export type AccountAccessFormValue =
  | { readonly kind: 'access'; readonly selection: CliModelAccessSelection }
  | ({ readonly kind: 'login' } & CliLoginSlashArgs)
  | { readonly kind: 'logout'; readonly target: CliLogoutTarget }
  | { readonly kind: 'key' };

interface AccountAccessFormProps {
  readonly availableRows: number;
  /** No model is connected yet: the form is the chat's "Connect a model"
   *  panel rather than account management. */
  readonly connecting: boolean;
  readonly onSelect: (value: AccountAccessFormValue) => void;
  readonly onCancel: () => void;
}

/** One provider's sign-in row for a transport: the browser, or the
 *  device code its toggle row lacks. */
function signInItem(
  target: SubscriptionProviderId,
  transport: 'auto' | 'device',
): SelectItem<AccountAccessFormValue> {
  const copy = SUBSCRIPTION_AUTH_COPY[target];
  return {
    value: { kind: 'login', target, transport },
    ...(transport === 'auto'
      ? { label: copy.signInLabel, description: copy.signInDescription }
      : { label: copy.deviceCodeLabel, description: DEVICE_CODE_DESCRIPTION }),
  };
}

function buildAccountAccessFormItems(
  input: CliModelAccessItemsInput,
): ReadonlyArray<SelectItem<AccountAccessFormValue>> {
  const toggleItems = buildCliModelAccessItems(input).map((item) => ({
    value: { kind: 'access' as const, selection: item.value },
    label: item.label,
    description: item.description,
    ...(item.disabled === true ? { disabled: true } : {}),
  }));
  if (input.kind !== 'loaded') {
    if (input.state === 'failed') {
      // Account state is unknown, so the form keeps every provider's sign-in
      // transports — this form is where every sign-in and sign-out lives, and recovery
      // actions matter most exactly when account state failed to load.
      return [
        ...toggleItems,
        ...SUBSCRIPTION_AUTH_PROVIDERS.flatMap((provider) => [
          signInItem(provider, 'auto'),
          signInItem(provider, 'device'),
        ]),
        API_KEY_ITEM,
      ];
    }
    return toggleItems;
  }

  const status = input.access;
  const accountItems: Array<SelectItem<AccountAccessFormValue>> =
    buildCliAccountAccessRows(status).map((row) => ({
      value:
        row.operation === 'sign-out'
          ? ({ kind: 'logout', target: row.provider } as const)
          : ({
              kind: 'login',
              target: row.provider,
              transport: 'auto',
            } as const),
      label: row.label,
      description: row.description,
    }));
  for (const provider of SUBSCRIPTION_AUTH_PROVIDERS) {
    if (status.subscriptions[provider].signedIn) continue;
    accountItems.push(signInItem(provider, 'device'));
  }
  const signedInCount = SUBSCRIPTION_AUTH_PROVIDERS.filter(
    (provider) => status.subscriptions[provider].signedIn,
  ).length;
  if (signedInCount >= 2) {
    accountItems.push({
      value: { kind: 'logout', target: 'all' },
      label: 'Sign out of all accounts',
    });
  }
  return [...toggleItems, ...accountItems, API_KEY_ITEM];
}

/** The key row of both panels: in `/login` it comes last, so the
 *  subscription rows keep their number hotkeys. */
const API_KEY_ITEM: SelectItem<AccountAccessFormValue> = {
  value: { kind: 'key' },
  label: PROVIDER_KEY_COPY.add,
  description: ONBOARDING_CHOICE_API_KEY.description,
};

/**
 * The first-run panel: only what can connect a model, worded as what it does.
 * Nothing is signed in yet (that is why the panel is open), so each
 * subscription row is the same sign-in-and-prefer action its `/login` toggle
 * runs; account management (sign-out) stays in `/login`.
 */
const CONNECT_ITEMS: ReadonlyArray<SelectItem<AccountAccessFormValue>> = [
  ...SUBSCRIPTION_AUTH_PROVIDERS.map(
    (provider): SelectItem<AccountAccessFormValue> => ({
      value: { kind: 'access', selection: { provider, state: 'on' } },
      label: SUBSCRIPTION_AUTH_COPY[provider].connect.label,
      description: SUBSCRIPTION_AUTH_COPY[provider].connect.description,
    }),
  ),
  API_KEY_ITEM,
  ...SUBSCRIPTION_AUTH_PROVIDERS.map((provider) =>
    signInItem(provider, 'device'),
  ),
];

export function AccountAccessForm(
  props: AccountAccessFormProps,
): React.JSX.Element {
  const { roots } = useChatProcess();
  const overview = useAsyncResource({
    load: () => loadCliModelAccessOverview(roots),
  });
  const { data, error } = overview;

  const items = props.connecting
    ? CONNECT_ITEMS
    : buildAccountAccessFormItems(
        data !== undefined
          ? { kind: 'loaded', access: data.access }
          : {
              kind: 'pending',
              state: error === undefined ? 'loading' : 'failed',
            },
      );
  let detailLines: readonly string[] | undefined;
  if (data !== undefined) {
    // The rows already describe each preference and account; the detail block
    // only carries what no row says.
    detailLines = [`Otherwise: ${OWN_API_KEYS.label}`];
  } else if (error !== undefined) {
    detailLines = [error];
  }

  return (
    <ListForm
      title={props.connecting ? ONBOARDING_CARD_TITLE : 'Account & access'}
      availableRows={props.availableRows}
      items={items}
      compactVisibleItems={items.length}
      description={
        props.connecting
          ? 'TeXRA needs a model to answer. Sign in to a subscription or add an API key.'
          : CLI_ACCOUNT_ACCESS_DESCRIPTION
      }
      detail={
        props.connecting ? undefined : (
          <Box marginTop={1} flexDirection="column">
            {detailLines === undefined ? (
              <LoadingIndicator label="Loading account access…" />
            ) : (
              detailLines.map((line, index) => (
                <Text key={`${index}:${line}`} dimColor>
                  {line}
                </Text>
              ))
            )}
          </Box>
        )
      }
      selectMarginTop={1}
      action="select"
      onSelect={props.onSelect}
      onCancel={props.onCancel}
    />
  );
}
