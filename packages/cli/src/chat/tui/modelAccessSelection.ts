import { Effect } from 'effect';

import { providerDisplayName } from '@texra-ai/llm';
import { getProviderKeyUrl } from '@texra/model/providerPresentation';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import {
  isSubscriptionAuthProvider,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import { setModelAccessPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import { subscriptionCoordinator } from '@texra/controllers/modelAccess/subscriptionProviders';

import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { OWN_API_KEYS } from '@ui/copy/modelAccess';
import { signInCliSubscription } from '@cli/runtime/models/subscriptionLogin';
import { type CliModelAccessSelection } from '@cli/runtime/models/modelAccessRoute';
import type { CliContext } from '@cli/runtime/platform/cliContext';
import type { CliSignInProgress } from '@cli/runtime/models/signInUrl';
import { subscriptionAccountLabel } from '@texra/shared/model/subscriptionAuthStatus';

/**
 * Apply one preference change and answer how it ended, in words: the app decides
 * (`setModelAccessPreference`), and the terminal gets the credential a
 * preference lacks its own way, signing in on the spot or naming where a key
 * is added. A program: the command action or slash handler runs it, where
 * its cancellation signal (if any) becomes fiber interruption of a sign-in
 * in flight.
 */
export const updateCliModelAccess = Effect.fn(
  'modelAccessSelection.updateCliModelAccess',
)(function* (
  config: ConfigProvider,
  context: CliContext,
  selection: CliModelAccessSelection,
  writeProgress: CliSignInProgress,
) {
  const { provider } = selection;
  const outcome = yield* setModelAccessPreference(
    config,
    provider,
    selection.state === 'on',
  );
  if (isSubscriptionAuthProvider(provider)) {
    const { subscriptionLabel, modelFamily } = SUBSCRIPTION_AUTH_COPY[provider];
    if (outcome === 'disabled') {
      return ACCOUNT_OUTCOME.planDisabled(subscriptionLabel, modelFamily);
    }
    // Signing in turns the preference on, and reads as every sign-in does.
    if (outcome === 'needs-sign-in') {
      const account = yield* signInCliSubscription(
        config,
        provider,
        'auto',
        context,
        writeProgress,
      );
      return SUBSCRIPTION_AUTH_COPY[provider].signedInEnabled(account.label);
    }
    const coordinator = yield* subscriptionCoordinator(provider);
    const { active } = yield* coordinator.getStatus();
    return `${ACCOUNT_OUTCOME.planEnabled(subscriptionLabel, modelFamily)} (${subscriptionAccountLabel(provider, active ?? {})}).`;
  }
  const plan = codingPlanForUsageRoute(provider);
  const { title } = plan.preference;
  switch (outcome) {
    case 'disabled':
      return ACCOUNT_OUTCOME.planDisabled(title, plan.modelFamily);
    case 'needs-key':
      // The provider API key is the plan's credential: there is no sign-in.
      return `${ACCOUNT_OUTCOME.planNeedsKey(title, providerDisplayName(plan.apiProvider))} Use /key or /config → API keys (get one at ${getProviderKeyUrl(config, plan.apiProvider)}).`;
    default:
      return joinFacts([
        ACCOUNT_OUTCOME.planEnabled(title, plan.modelFamily),
        `other models still use ${OWN_API_KEYS.inline}.`,
      ]);
  }
});
