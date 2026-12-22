import { type BrowserWindow, clipboard } from 'electron';
import { Effect } from 'effect';
import { formatError } from '@texra-ai/worldline/schemas';
import { fromHostSync } from '@texra/controllers/session/hostCallFailure';
import {
  showDeviceCode,
  type SubscriptionProviderId,
  type SubscriptionSignInPresenter,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import type { Dialogs, HostFailed } from '@texra/hosts/uiHosts';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { choose } from './desktopDialogs.js';
import type { DesktopSpawn } from './desktopWindows.js';

/** A clipboard that throws is a typed failure. Copying the sign-in link
 *  fails with it; the device-code dialog logs it and still shows the code. */
const copyToClipboard = (text: string) =>
  fromHostSync('clipboard.writeText', () => clipboard.writeText(text));

/**
 * How each provider's sign-in reaches the user of this window: the default
 * browser, with a dialog that offers the link for another one, or the
 * one-time code when no browser can take the callback.
 */
export const desktopSignInPresenter =
  (options: {
    readonly window: BrowserWindow;
    /** Fails without a dialog of its own: the sign-in reports a missing
     *  browser and falls back to a device code. */
    readonly openExternal: (url: string) => Effect.Effect<void, HostFailed>;
    readonly notify: Dialogs['notify'];
    /** Runs the link's dialog beside the sign-in. */
    readonly spawn: DesktopSpawn;
  }) =>
  (providerId: SubscriptionProviderId): SubscriptionSignInPresenter => {
    const { window, openExternal, notify, spawn } = options;
    const { label, sessionName, signInLabel } =
      SUBSCRIPTION_AUTH_COPY[providerId];
    /** A failure is reported in its own dialog and never ends the sign-in. */
    const offerLink = (url: string) =>
      choose(window, {
        type: 'info',
        message: SIGN_IN_PROMPT.inProgress(label),
        detail: `Opened your default browser. ${SIGN_IN_PROMPT.otherBrowser(sessionName)}`,
        choices: [
          { label: SIGN_IN_PROMPT.copyLinkLabel, value: url, default: true },
        ],
        close: 'Close',
      }).pipe(
        Effect.flatMap((copy) => (copy ? copyToClipboard(copy) : Effect.void)),
        Effect.catch((failure) =>
          notify(
            'error',
            formatError(SIGN_IN_PROMPT.presentFailed(label), failure),
          ),
        ),
      );
    return {
      presentSignInUrl: (url) =>
        Effect.andThen(
          openExternal(url),
          Effect.sync(() => spawn(offerLink(url))),
        ),
      presentDeviceCode: (prompt) =>
        showDeviceCode(label, prompt, {
          copy: copyToClipboard,
          ask: (heading, steps) =>
            choose(window, {
              type: 'info',
              message: heading ?? signInLabel,
              detail: steps,
              choices: [
                {
                  label: SIGN_IN_PROMPT.openVerificationLabel,
                  value: true,
                  default: true,
                },
              ],
              close: 'Close',
            }).pipe(Effect.map((open) => open === true)),
          open: openExternal,
        }),
    };
  };
