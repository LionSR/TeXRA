import { type BrowserWindow, clipboard } from 'electron';
import { Effect } from 'effect';
import type { SubscriptionDeviceCodePrompt } from '@texra-ai/llm/node';
import { fromHostSync } from '@texra/controllers/session/hostCallFailure';
import {
  deviceCodeDetail,
  verificationTarget,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { choose } from './desktopDialogs.js';

/** A synchronous clipboard throw is a typed failure. Copying the sign-in
 *  link lets it reach the presenter's `onError` and the failure dialog; the
 *  device-code dialog logs it and still shows the code. */
const copyToClipboard = (text: string) =>
  fromHostSync('clipboard.writeText', () => clipboard.writeText(text));

/**
 * The window's subscription sign-in dialogs: the "sign in in your other
 * browser" link after a loopback launch, and the one-time code for the
 * device-code fallback when no browser can take the callback.
 */
export function desktopSignInPresenters(
  window: BrowserWindow,
  openExternal: (url: string) => Effect.Effect<void, Error>,
) {
  return {
    presentSubscriptionSignInUrl: (
      url: string,
      providerId: SubscriptionProviderId,
    ) =>
      choose(window, {
        type: 'info',
        message: SIGN_IN_PROMPT.inProgress(
          SUBSCRIPTION_AUTH_COPY[providerId].label,
        ),
        detail: `Opened your default browser. ${SIGN_IN_PROMPT.otherBrowser(SUBSCRIPTION_AUTH_COPY[providerId].sessionName)}`,
        choices: [
          { label: SIGN_IN_PROMPT.copyLinkLabel, value: url, default: true },
        ],
        close: 'Close',
      }).pipe(
        Effect.flatMap((copy) => (copy ? copyToClipboard(copy) : Effect.void)),
      ),
    presentSubscriptionDeviceCode: Effect.fn('presentSubscriptionDeviceCode')(
      function* (
        prompt: SubscriptionDeviceCodePrompt,
        providerId: SubscriptionProviderId,
        reason: string | undefined,
      ) {
        const { label, signInLabel } = SUBSCRIPTION_AUTH_COPY[providerId];
        const detail = yield* deviceCodeDetail(
          copyToClipboard,
          label,
          prompt,
          reason,
        );
        const verificationUrl = yield* choose(window, {
          type: 'info',
          message: signInLabel,
          detail,
          choices: [
            {
              label: SIGN_IN_PROMPT.openVerificationLabel,
              value: verificationTarget(prompt),
              default: true,
            },
          ],
          close: 'Close',
        });
        if (verificationUrl) yield* openExternal(verificationUrl);
      },
    ),
  };
}
