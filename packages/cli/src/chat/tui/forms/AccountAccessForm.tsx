import { Box, Text } from 'ink';

import {
  joinFacts,
  SUBSCRIPTION_AUTH_PROVIDERS,
  subscriptionOn,
} from '@texra-ai/worldline/schemas';
import type {
  CliLogoutTarget,
  CliLoginSlashArgs,
} from '@cli/runtime/models/loginOptions';
import {
  CLI_ACCOUNT_ACCESS_DESCRIPTION,
  type CliModelAccessSelection,
} from '@cli/runtime/models/modelAccessRoute';

import type { SelectItem } from '@cli/tui/ui/Select';
import { LoadingIndicator } from '@cli/tui/ui/LoadingIndicator';
import { ToneLine } from '@cli/tui/ui/ToneLine';
import {
  readModelAccessStatus,
  type ModelAccessStatus,
} from '@texra/controllers/modelAccess/modelAccessPreference';
import type { SubscriptionProviderId } from '@texra/controllers/modelAccess/subscriptionProviders';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import {
  signedInAccount,
  subscriptionAccountLabel,
} from '@texra/shared/model/subscriptionAuthStatus';
import { PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import {
  codingPlanStatusText,
  OTHERWISE_OWN_API_KEYS,
  subscriptionStatusText,
} from '@ui/copy/modelAccess';
import {
  ACCOUNT_LIST,
  DEVICE_CODE_DESCRIPTION,
  SUBSCRIPTION_AUTH_COPY,
} from '@ui/copy/accountAuth';
import {
  ONBOARDING_CARD_TITLE,
  ONBOARDING_CHOICE_API_KEY,
  ONBOARDING_WAYS,
  TEXRA_TAGLINE,
  WELCOME_TITLE,
} from '@ui/copy/onboarding';
import { ListForm } from './_shared/ListForm';
import { useAsyncResource } from './_shared/useAsyncListForm';
import { useChatProcess } from '../chatProcess';

export type AccountAccessFormValue =
  | { readonly kind: 'access'; readonly selection: CliModelAccessSelection }
  | ({ readonly kind: 'login' } & CliLoginSlashArgs)
  | { readonly kind: 'logout'; readonly target: CliLogoutTarget }
  | {
      readonly kind: 'use';
      readonly target: SubscriptionProviderId;
      readonly account: string;
    }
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

/**
 * The rows of `/login`: a preference toggle per subscription and coding
 * plan, then the account rows, one per provider by sign-in state and stored
 * preference. A signed-in subscription gets exactly one sign-out row, for
 * the account in use, and a row to use each other account signed in. A
 * signed-out one gets a browser sign-in row only when its preference is
 * still on (an expired or revoked session blocking the preference): with
 * the preference off the toggle row is already the sign-in path, and a
 * second row would be two controls for one action.
 */
function buildAccountAccessFormItems(
  access: ModelAccessStatus | 'loading' | 'failed',
): ReadonlyArray<SelectItem<AccountAccessFormValue>> {
  const status = typeof access === 'string' ? undefined : access;
  const toggle = (
    provider: CliModelAccessSelection['provider'],
    label: string,
    preferred: boolean | undefined,
    description: string | undefined,
  ): SelectItem<AccountAccessFormValue> => ({
    value: {
      kind: 'access',
      selection: { provider, state: preferred === true ? 'off' : 'on' },
    },
    label,
    description:
      description ??
      (access === 'loading'
        ? 'Loading current preference'
        : 'Current preference unavailable'),
    ...(status === undefined ? { disabled: true } : {}),
  });
  const toggleItems = [
    ...SUBSCRIPTION_AUTH_PROVIDERS.map((provider) => {
      const subscription = status?.subscriptions[provider];
      return toggle(
        provider,
        SUBSCRIPTION_AUTH_COPY[provider].subscriptionLabel,
        subscription &&
          subscriptionOn(subscription.preferSubscription, subscription),
        subscription && subscriptionStatusText(provider, subscription),
      );
    }),
    ...CODING_PLAN_SUBSCRIPTIONS.map((plan) =>
      toggle(
        plan.usageRoute,
        plan.preference.title,
        status?.codingPlans[plan.usageRoute].on,
        status && codingPlanStatusText(status.codingPlans[plan.usageRoute]),
      ),
    ),
  ];
  if (status === undefined) {
    if (access === 'failed') {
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

  const accountItems: Array<SelectItem<AccountAccessFormValue>> = [];
  for (const provider of SUBSCRIPTION_AUTH_PROVIDERS) {
    const subscription = status.subscriptions[provider];
    const active = signedInAccount(subscription);
    if (active) {
      accountItems.push({
        value: { kind: 'logout', target: provider },
        label: SUBSCRIPTION_AUTH_COPY[provider].signOutLabel,
        description: subscriptionAccountLabel(provider, active),
      });
      for (const other of subscription.accounts) {
        if (!other.signedIn || other.key === active.key) continue;
        const name = subscriptionAccountLabel(provider, other);
        accountItems.push({
          value: { kind: 'use', target: provider, account: other.key },
          label: ACCOUNT_LIST.useLabel(name),
          description: `${SUBSCRIPTION_AUTH_COPY[provider].label} account`,
        });
      }
    } else if (subscriptionOn(subscription.preferSubscription, subscription)) {
      accountItems.push(signInItem(provider, 'auto'));
    }
  }
  for (const provider of SUBSCRIPTION_AUTH_PROVIDERS) {
    if (signedInAccount(status.subscriptions[provider])) continue;
    accountItems.push(signInItem(provider, 'device'));
  }
  const signedInCount = SUBSCRIPTION_AUTH_PROVIDERS.flatMap((provider) =>
    status.subscriptions[provider].accounts.filter(
      (account) => account.signedIn,
    ),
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
  const { data, error } = useAsyncResource({
    load: () => readModelAccessStatus(roots),
  });

  const items = props.connecting
    ? CONNECT_ITEMS
    : buildAccountAccessFormItems(
        data ?? (error === undefined ? 'loading' : 'failed'),
      );
  // The rows already describe each preference and account; the detail block
  // only carries what no row says, or why nothing loaded.
  let detail: React.JSX.Element;
  if (data !== undefined) {
    detail = <Text dimColor>{OTHERWISE_OWN_API_KEYS}</Text>;
  } else if (error !== undefined) {
    detail = <ToneLine tone="danger" text={error} />;
  } else {
    detail = <LoadingIndicator label="Loading account access…" />;
  }

  return (
    <ListForm
      title={
        props.connecting
          ? joinFacts([WELCOME_TITLE, ONBOARDING_CARD_TITLE])
          : 'Account & access'
      }
      availableRows={props.availableRows}
      items={items}
      description={
        props.connecting
          ? `${TEXRA_TAGLINE} ${ONBOARDING_WAYS}`
          : CLI_ACCOUNT_ACCESS_DESCRIPTION
      }
      detail={
        props.connecting ? undefined : (
          <Box marginTop={1} flexDirection="column">
            {detail}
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
