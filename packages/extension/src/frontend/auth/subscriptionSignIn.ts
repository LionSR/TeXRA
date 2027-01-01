// Third-party imports
import { Effect } from 'effect';

// Local imports
import { Cancelled } from '@texra-ai/worldline/schemas';
import { vscodeOpener } from '@frontend/hosts/VscodeExternalOpener';
import { copyText, vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { showLoggedInfoMessage } from '@frontend/ui/errorHandlingUtils';
import { withVSCodeProgress } from '@frontend/ui/progress';
import {
  showDeviceCode,
  signInSubscription,
  type SubscriptionAccount,
  type SubscriptionProviderId,
  type SubscriptionSignInPresenter,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import type { AppSignals, ConfigProvider } from '@texra-ai/worldline/plugins';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import type { HttpClient } from 'effect/http';

const OPEN_DEFAULT_BROWSER = 'Open in Default Browser';

/** How VS Code shows a subscription sign-in prompt. */
function vscodePresenter(
  providerId: SubscriptionProviderId,
): SubscriptionSignInPresenter {
  const { label, signInLabel, sessionName, copyTarget } =
    SUBSCRIPTION_AUTH_COPY[providerId];
  return {
    presentDeviceCode: (prompt) =>
      showDeviceCode(label, prompt, {
        copy: copyText,
        ask: (heading, steps) =>
          vscodeUi
            .ask('info', heading === null ? steps : `${heading}\n${steps}`, [
              SIGN_IN_PROMPT.openVerificationLabel,
            ])
            .pipe(
              Effect.map(
                (choice) => choice === SIGN_IN_PROMPT.openVerificationLabel,
              ),
            ),
        open: vscodeOpener.openExternal,
      }),
    presentSignInUrl: Effect.fn('subscriptionSignIn.presentSignInUrl')(
      function* (url) {
        // `openExternal` always targets the system default browser. The
        // loopback callback accepts the redirect from any browser, so a user
        // signed in to the provider in another one gets a link to paste there.
        const choice = yield* vscodeUi.ask(
          'info',
          `${signInLabel}. ${SIGN_IN_PROMPT.otherBrowser(sessionName)}`,
          [OPEN_DEFAULT_BROWSER, SIGN_IN_PROMPT.copyLinkLabel],
          { modal: true },
        );
        if (choice === SIGN_IN_PROMPT.copyLinkLabel) {
          yield* copyText(url);
          yield* showLoggedInfoMessage(SIGN_IN_PROMPT.linkCopied(copyTarget));
          return;
        }
        if (choice !== OPEN_DEFAULT_BROWSER) return yield* new Cancelled();
        yield* vscodeOpener.openExternal(url);
      },
    ),
  };
}

/**
 * Run one subscription's sign-in over VS Code's prompts, under a progress
 * notification that lives for exactly as long as the sign-in. The caller
 * tells the user how it ended; a dismissed browser-choice dialog fails with
 * `Cancelled`.
 */
export function signInWithSubscription(
  config: ConfigProvider,
  providerId: SubscriptionProviderId,
  account?: string,
): Effect.Effect<
  SubscriptionAccount,
  Error,
  HttpClient.HttpClient | SubscriptionAccounts | AppSignals
> {
  return withVSCodeProgress(
    {
      title: SIGN_IN_PROMPT.inProgress(
        SUBSCRIPTION_AUTH_COPY[providerId].label,
      ),
    },
    () =>
      signInSubscription(providerId, {
        present: vscodePresenter(providerId),
        config,
        account,
      }),
  );
}
