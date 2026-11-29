import {
  joinFacts,
  SUBSCRIPTION_AUTH_PROVIDERS,
} from '@texra-ai/worldline/schemas';
import type { ModelAccessStatus } from '@texra/controllers/modelAccess/modelAccessPreference';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import {
  CODING_PLAN_SUBSCRIPTIONS,
  type CodingPlanSubscription,
} from '@texra/shared/model/codingPlans';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

// Kept to one rendered row: the /login form and the account panel both
// budget a single line for this description (75 columns at most).
export const CLI_ACCOUNT_ACCESS_DESCRIPTION =
  'Sign in or out, set subscription preferences, and how the rest is paid for.';

/** A sign-in subscription, or the route of a coding plan. */
type CliSubscriptionProvider =
  | SubscriptionAuthStatus['provider']
  | CodingPlanSubscription['usageRoute'];

export type CliModelAccessSelection = {
  readonly provider: CliSubscriptionProvider;
  /** The preference state the selection turns on or off. */
  readonly state: 'off' | 'on';
};

interface CliModelAccessItem {
  readonly value: CliModelAccessSelection;
  readonly label: string;
  readonly description: string;
  readonly disabled?: boolean;
}

export type CliModelAccessItemsInput =
  | {
      readonly kind: 'loaded';
      readonly access: ModelAccessStatus;
    }
  | {
      readonly kind: 'pending';
      readonly state: 'failed' | 'loading';
    };

/** Format one subscription preference independently of its session. */
export function formatCliSubscriptionPreference(
  status: SubscriptionAuthStatus,
): string {
  const on = status.preferSubscription;
  let detail = on ? 'sign in required' : 'select to sign in and turn on';
  if (status.signedIn) {
    detail = subscriptionAccountLabel(status.provider, status);
  }
  return joinFacts([on ? 'On' : 'Off', detail]);
}

function formatCliKeyedSubscriptionPreference(
  preferenceOn: boolean,
  keySet: boolean | undefined,
): string {
  const set = keySet === true;
  const detail = preferenceOn
    ? set
      ? 'key configured'
      : 'key required'
    : set
      ? 'select to turn on'
      : 'key required to enable';
  return joinFacts([preferenceOn ? 'On' : 'Off', detail]);
}

/** Read one plan from the canonical status map. */
export function cliCodingPlanStatus(
  status: ModelAccessStatus,
  plan: CodingPlanSubscription,
): ModelAccessStatus['codingPlans'][CodingPlanSubscription['usageRoute']] {
  return status.codingPlans[plan.usageRoute];
}

/** Format any catalogued coding-plan preference. */
export function formatCliCodingPlanPreference(
  status: ModelAccessStatus,
  plan: CodingPlanSubscription,
): string {
  const state = cliCodingPlanStatus(status, plan);
  return formatCliKeyedSubscriptionPreference(state.preferred, state.keySet);
}

/** Build the canonical choices shown by every model-access picker. */
export function buildCliModelAccessItems(
  input: CliModelAccessItemsInput,
): CliModelAccessItem[] {
  const status = input.kind === 'loaded' ? input.access : undefined;
  let pendingDescription = '';
  if (input.kind === 'pending') {
    pendingDescription =
      input.state === 'loading'
        ? 'Loading current preference'
        : 'Current preference unavailable';
  }
  const oauthPreferenceItems = SUBSCRIPTION_AUTH_PROVIDERS.map((provider) => {
    const subscription = status?.subscriptions[provider];
    return {
      value: {
        provider,
        state: subscription?.preferSubscription ? 'off' : 'on',
      },
      label: SUBSCRIPTION_AUTH_COPY[provider].subscriptionLabel,
      description: subscription
        ? formatCliSubscriptionPreference(subscription)
        : pendingDescription,
      ...(status === undefined ? { disabled: true } : {}),
    };
  }) satisfies CliModelAccessItem[];
  const codingPlanItems = CODING_PLAN_SUBSCRIPTIONS.map((plan) => {
    const planStatus = status ? cliCodingPlanStatus(status, plan) : undefined;
    return {
      value: {
        provider: plan.usageRoute,
        state: planStatus?.preferred ? ('off' as const) : ('on' as const),
      },
      label: plan.preference.title,
      description: planStatus
        ? formatCliKeyedSubscriptionPreference(
            planStatus.preferred,
            planStatus.keySet,
          )
        : pendingDescription,
      ...(status === undefined ? { disabled: true } : {}),
    };
  });
  return [...oauthPreferenceItems, ...codingPlanItems];
}

interface CliAccountAccessRow {
  readonly provider: SubscriptionAuthStatus['provider'];
  readonly operation: 'sign-in' | 'sign-out';
  readonly label: string;
  readonly description: string;
}

/**
 * Account rows of the merged account & access surfaces, deduped per provider
 * by sign-in state and stored preference. A signed-in subscription gets
 * exactly one sign-out row. A signed-out one gets a browser sign-in row only
 * when its preference is still 'on' (an expired or revoked session blocking
 * the preference) — with the preference 'off' the toggle row is already the
 * sign-in path, and a second row would be two controls for one action.
 */
export function buildCliAccountAccessRows(
  status: ModelAccessStatus,
): readonly CliAccountAccessRow[] {
  const rows: CliAccountAccessRow[] = [];
  for (const provider of SUBSCRIPTION_AUTH_PROVIDERS) {
    const subscription = status.subscriptions[provider];
    const copy = SUBSCRIPTION_AUTH_COPY[provider];
    if (subscription.signedIn) {
      rows.push({
        provider,
        operation: 'sign-out',
        label: copy.signOutLabel,
        description: subscriptionAccountLabel(provider, subscription),
      });
    } else if (subscription.preferSubscription) {
      rows.push({
        provider,
        operation: 'sign-in',
        label: copy.signInLabel,
        description: copy.signInDescription,
      });
    }
  }
  return rows;
}
