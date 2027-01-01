/**
 * CLI half of a subscription OAuth login (ChatGPT, Grok, …): whether this
 * terminal can open a browser, and how it renders each prompt. The flow
 * itself is the app's `signInSubscription`.
 */
import { Effect } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { SUBSCRIPTION_AUTH_PROVIDERS } from '@texra-ai/worldline/schemas';
import {
  signInSubscription,
  signOutSubscription,
  subscriptionCoordinator,
  verificationTarget,
  type SubscriptionProviderId,
  type SubscriptionSignInPresenter,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

import { launchBrowser } from './browser';
import { interactiveTerminalFailure } from '../terminal/terminalRequirements';
import { cliEnvValue, type CliContext } from '../platform/cliContext';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';

/** The command that signs in to each subscription, with what it does: the
 *  help examples and every hint that names a sign-in read these, so a new
 *  subscription shows in all of them. */
export const SUBSCRIPTION_LOGIN_COMMANDS = Object.freeze(
  SUBSCRIPTION_AUTH_PROVIDERS.map((provider) =>
    Object.freeze({
      command: `texra auth ${provider} login`,
      description: `sign in with a ${SUBSCRIPTION_AUTH_COPY[provider].subscriptionLabel}`,
    }),
  ),
);

/** "`texra auth chatgpt login` or `texra auth grok login`". */
export const SUBSCRIPTION_LOGIN_HINT = SUBSCRIPTION_LOGIN_COMMANDS.map(
  ({ command }) => `\`${command}\``,
).join(' or ');

/**
 * Where a sign-in says how it is going. `copy` marks the instructions (the
 * URL, the device code) apart from status lines, so a sink that shows only
 * its latest message still keeps the instructions on screen, and is what its
 * copy key puts on the clipboard.
 * `persistent` marks guidance (a hint, a failed launch) that must outlive the
 * next status line without being styled as text to copy.
 */
export type CliSignInProgress = (
  message: string,
  options?: { readonly copy?: string; readonly persistent?: boolean },
) => void;

/** Whether a sign-in link can be opened from this terminal: not in a remote
 *  shell, with non-text output, or in a non-TTY, headless or dumb one. */
const canOpenBrowser = (context: CliContext): boolean =>
  context.outputFormat === 'text' &&
  interactiveTerminalFailure(context) === undefined &&
  // An SSH session (one of these set) probably cannot open a local
  // browser or receive a loopback callback.
  !['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY'].some((name) =>
    Boolean(cliEnvValue(name)),
  );

/**
 * One subscription sign-in program for every OAuth provider: a sign-in again
 * to the stored `account` when given, else an added account. The provider
 * decides which of the two prompts it shows. A link is opened when
 * `openBrowser` allows it and this terminal can, and printed either way. The
 * command action or slash handler runs it, where its cancellation signal (if
 * any) becomes fiber interruption.
 */
export const signInCliSubscription = Effect.fn(
  'subscriptionLogin.signInCliSubscription',
)(function* (
  config: ConfigProvider,
  providerId: SubscriptionProviderId,
  openBrowser: boolean,
  context: CliContext,
  writeProgress: CliSignInProgress,
  account?: string,
) {
  const { label, sessionName } = SUBSCRIPTION_AUTH_COPY[providerId];
  writeProgress(SIGN_IN_PROMPT.inProgress(label));
  // The presenter port runs with nothing in context, so the spawner this
  // program holds is handed to the browser launch.
  const spawner = yield* ChildProcessSpawner;
  const present: SubscriptionSignInPresenter = {
    presentDeviceCode: (prompt) =>
      Effect.sync(() => {
        const verificationUrl = verificationTarget(prompt);
        const steps = SIGN_IN_PROMPT.deviceCodeSteps(
          label,
          { ...prompt, verificationUrl },
          false,
        );
        writeProgress(`${steps}\nWaiting for approval… (Ctrl-C cancels)`, {
          copy: prompt.userCode,
        });
      }),
    // The URL is a loopback address on the machine running texra. It is always
    // shown, once (transcript sinks append): the launcher may open a browser
    // signed in to another account, or stay open until the browser exits. A
    // launch that fails is the sign-in's to answer, with a one-time device
    // code where the provider has one.
    presentSignInUrl: Effect.fnUntraced(
      function* (url) {
        writeProgress(`${label} sign-in URL:\n${url}`, { copy: url });
        if (!openBrowser || !canOpenBrowser(context)) {
          writeProgress(
            'Over SSH or in a container, forward the callback port to open it from your local browser.',
            { persistent: true },
          );
          return;
        }
        writeProgress('Opening the browser…');
        yield* launchBrowser(url).pipe(
          Effect.tapError(() =>
            Effect.sync(() =>
              writeProgress('Could not open the browser.', {
                persistent: true,
              }),
            ),
          ),
        );
        writeProgress(
          `Browser opened. ${SIGN_IN_PROMPT.otherBrowser(sessionName)}`,
        );
      },
      Effect.provideService(ChildProcessSpawner, spawner),
    ),
  };

  return yield* signInSubscription(providerId, {
    present,
    config,
    account,
  });
});

/**
 * Sign out of `account` of a subscription provider, or of its active
 * account; when no other account takes over, none is in use. Undefined:
 * no account was signed in. The command action or slash handler runs the
 * program at its Promise edge.
 */
export const signOutCliSubscription = Effect.fn(
  'subscriptionLogin.signOutCliSubscription',
)(function* (providerId: SubscriptionProviderId, account?: string) {
  const coordinator = yield* subscriptionCoordinator(providerId);
  const key = account ?? (yield* coordinator.getStatus()).active?.key;
  if (key === undefined) return undefined;
  return yield* signOutSubscription(providerId, key);
});
