import { Effect } from 'effect';

import { providerDisplayName } from '@texra-ai/llm';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import {
  isSubscriptionAuthProvider,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { setModelAccessPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import { subscriptionCoordinator } from '@texra/controllers/modelAccess/subscriptionProviders';
import { getProviderKeyUrl } from '@texra/model/providerPresentation';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import { subscriptionAccountLabel } from '@texra/shared/model/subscriptionAuthStatus';
import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { OWN_API_KEYS } from '@ui/copy/modelAccess';

import { loadCliDetailedAccountStatusLines } from '@cli/chat/tui/apiStatus';
import { type CliModelAccessSelection } from '@cli/runtime/models/modelAccessRoute';

import { loginWith } from './loginCommands';
import {
  type SlashCommandOutput,
  type SlashCommandContext,
  transcriptSlashCommandOutput,
} from './slashContext';

/** Where the terminal shows a coding plan's switch, for the tip a saved
 *  key reports (`commitProviderKey`). */
export const CLI_PLAN_SWITCH_PLACE = '`/login` or `/config`';

/**
 * Apply one preference change and say how it ended: the app decides
 * (`setModelAccessPreference`), and the terminal gets the credential a
 * preference lacks its own way, signing in on the spot or naming where a key
 * is added. Cancellation is the caller interrupting this program: the sign-in
 * it drives stops where it stands.
 */
export const applyCliModelAccessSelection = Effect.fn(
  'applyCliModelAccessSelection',
)(function* (
  selection: CliModelAccessSelection,
  context: SlashCommandContext,
  output: SlashCommandOutput,
) {
  const { config } = context.cliContext;
  const { provider } = selection;
  const outcome = yield* setModelAccessPreference(
    config,
    provider,
    selection.state === 'on',
  );
  if (isSubscriptionAuthProvider(provider)) {
    const { subscriptionLabel, modelFamily } = SUBSCRIPTION_AUTH_COPY[provider];
    if (outcome === 'disabled') {
      return output.appendOutcome(
        ACCOUNT_OUTCOME.planDisabled(subscriptionLabel, modelFamily),
      );
    }
    // Signing in turns the preference on, and reads as every sign-in does.
    if (outcome === 'needs-sign-in') {
      return yield* loginWith(
        { target: provider, openBrowser: true },
        context,
        output,
      );
    }
    const coordinator = yield* subscriptionCoordinator(provider);
    const { active } = yield* coordinator.getStatus();
    return output.appendOutcome(
      `${ACCOUNT_OUTCOME.planEnabled(subscriptionLabel, modelFamily)} (${subscriptionAccountLabel(provider, active ?? {})}).`,
    );
  }
  const plan = codingPlanForUsageRoute(provider);
  const { title } = plan.preference;
  switch (outcome) {
    case 'disabled':
      return output.appendOutcome(
        ACCOUNT_OUTCOME.planDisabled(title, plan.modelFamily),
      );
    case 'needs-key':
      // The provider API key is the plan's credential: there is no sign-in.
      return output.appendOutcome(
        `${ACCOUNT_OUTCOME.planNeedsKey(title, providerDisplayName(plan.apiProvider))} Use /key or /config → API keys (get one at ${getProviderKeyUrl(config, plan.apiProvider)}).`,
      );
    default:
      return output.appendOutcome(
        joinFacts([
          ACCOUNT_OUTCOME.planEnabled(title, plan.modelFamily),
          `other models still use ${OWN_API_KEYS.inline}.`,
        ]),
      );
  }
});

/** `/login status`: every sign-in, route preference, and quota in one list. */
export const showCliAccountStatus = Effect.fn('showCliAccountStatus')(
  function* (config: ConfigProvider) {
    const lines = yield* loadCliDetailedAccountStatusLines(config);
    transcriptSlashCommandOutput.appendOutcome(lines.join('\n'));
  },
);
