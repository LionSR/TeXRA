import {
  joinFacts,
  type SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import type { ModelAccessStatus } from '@texra/controllers/modelAccess/modelAccessPreference';
import {
  signedInAccount,
  subscriptionAccountLabel,
  subscriptionOn,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import type { CodingPlanSubscription } from '@texra/shared/model/codingPlans';
import { PLAN_SETUP } from '@ui/copy/modelAccess';

// Kept to one rendered row: the /login form and the account panel both
// budget a single line for this description (75 columns at most).
export const CLI_ACCOUNT_ACCESS_DESCRIPTION =
  'Sign in or out, set subscription preferences, and how the rest is paid for.';

/** A sign-in subscription, or the route of a coding plan. */
type CliSubscriptionProvider =
  | SubscriptionAuthProvider
  | CodingPlanSubscription['usageRoute'];

export type CliModelAccessSelection = {
  readonly provider: CliSubscriptionProvider;
  /** The preference state the selection turns on or off. */
  readonly state: 'off' | 'on';
};

/** Format one subscription preference independently of its session. */
export function formatCliSubscriptionPreference(
  provider: SubscriptionAuthProvider,
  status: SubscriptionAuthStatus,
): string {
  const on = subscriptionOn(status);
  let detail = on ? PLAN_SETUP.signInRequired : 'select to sign in and turn on';
  const account = signedInAccount(status);
  if (account) {
    detail = subscriptionAccountLabel(provider, account);
  }
  return joinFacts([on ? 'On' : 'Off', detail]);
}

/** Format any catalogued coding-plan preference. */
export function formatCliCodingPlanPreference(
  status: ModelAccessStatus,
  plan: CodingPlanSubscription,
): string {
  const { preferred, keySet } = status.codingPlans[plan.usageRoute];
  if (keySet !== true)
    return joinFacts([
      preferred ? 'On, but has no key' : 'Off',
      'add its key with /key',
    ]);
  return joinFacts(
    preferred ? ['On', PLAN_SETUP.keyConfigured] : ['Off', 'select to turn on'],
  );
}
