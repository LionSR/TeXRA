import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import type { CodingPlanSubscription } from '@texra/shared/model/codingPlans';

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
