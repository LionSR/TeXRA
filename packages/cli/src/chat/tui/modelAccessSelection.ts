import { Effect } from 'effect';

import { providerDisplayName } from '@texra-ai/llm';
import { getProviderKeyUrl } from '@texra/model/providerPresentation';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { isSubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import { setModelAccessPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import { subscriptionProvider } from '@texra/controllers/modelAccess/subscriptionProviders';

import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { OWN_API_KEYS } from '@ui/copy/modelAccess';
import {
  resolveLoginTransport,
  signInCliSubscription,
  type CliSubscriptionLoginOptions,
} from '@cli/runtime/models/subscriptionLogin';
import { type CliModelAccessSelection } from '@cli/runtime/models/modelAccessRoute';
import type { CliContext } from '@cli/runtime/platform/cliContext';

/**
 * Apply one preference change and word how it ended: the app decides
 * (`setModelAccessPreference`), and the terminal gets the credential a
 * preference lacks its own way, signing in on the spot or naming where a key
 * is added. A program: the command action or slash handler runs it, where
 * its cancellation signal (if any) becomes fiber interruption of a sign-in
 * in flight.
 */
export const updateCliModelAccess = Effect.fn(
  'modelAccessSelection.updateCliModelAccess',
)(function* (
  stores: SettingsStores,
  context: CliContext | undefined,
  selection: CliModelAccessSelection,
  options: CliSubscriptionLoginOptions = { writeProgress: () => undefined },
) {
  const { provider } = selection;
  const outcome = yield* setModelAccessPreference(
    stores,
    provider,
    selection.state === 'on',
  );
  if (isSubscriptionAuthProvider(provider)) {
    const { modelFamily, getStatus } = subscriptionProvider(provider);
    const { subscriptionLabel } = SUBSCRIPTION_AUTH_COPY[provider];
    if (outcome === 'disabled') {
      return {
        message: ACCOUNT_OUTCOME.planDisabled(subscriptionLabel, modelFamily),
      };
    }
    // Signing in turns the preference on, and reads as every sign-in does.
    if (outcome === 'needs-sign-in') {
      const account = yield* signInCliSubscription(
        stores,
        provider,
        context == null ? 'auto' : resolveLoginTransport(context, 'auto'),
        options,
      );
      return {
        message: SUBSCRIPTION_AUTH_COPY[provider].signedInEnabled(
          account.label,
        ),
      };
    }
    const account = yield* getStatus();
    return {
      message: `${subscriptionLabel} enabled for ${modelFamily} (${account.label}).`,
    };
  }
  const plan = codingPlanForUsageRoute(provider);
  const { title } = plan.preference;
  switch (outcome) {
    case 'disabled':
      return { message: ACCOUNT_OUTCOME.planDisabled(title, plan.modelFamily) };
    case 'needs-key':
      // The provider API key is the plan's credential: there is no sign-in.
      return {
        message: `No ${providerDisplayName(plan.apiProvider)} API key configured — add one with /key or /config → API keys (get one at ${yield* getProviderKeyUrl(stores, plan.apiProvider)}).`,
      };
    default:
      return {
        message: `${title} enabled for ${plan.modelFamily} · other models still use ${OWN_API_KEYS.inline}.`,
      };
  }
});
