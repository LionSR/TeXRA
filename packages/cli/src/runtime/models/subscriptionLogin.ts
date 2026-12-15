/**
 * CLI half of a subscription OAuth login (ChatGPT, Grok, …): which transport
 * this terminal can use, and how a terminal renders each prompt. The flow
 * itself and every provider binding come from the shared
 * `SUBSCRIPTION_PROVIDERS` catalog.
 */
import { Effect } from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import {
  ensureError,
  SUBSCRIPTION_AUTH_PROVIDERS,
} from '@texra-ai/worldline/schemas';
import {
  subscriptionProvider,
  verificationTarget,
  type SubscriptionProviderId,
  type SubscriptionSignInPresenter,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

import type { LoginTransport } from './loginOptions';
import { presentCliSignInUrl, type CliSignInProgress } from './signInUrl';
import { interactiveTerminalFailure } from '../terminal/terminalRequirements';
import { cliEnvValue, type CliContext } from '../platform/cliContext';
import type { SettingsStores } from '@texra-ai/worldline/plugins';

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

/** The line a sign-in starts with, for the transport it runs on. */
export function loginStartMessage(
  providerId: SubscriptionProviderId,
  transport: LoginTransport,
): string {
  const copy = SUBSCRIPTION_AUTH_COPY[providerId];
  switch (transport) {
    case 'device':
      return copy.startingDevice;
    case 'no-browser':
      return copy.startingNoBrowser;
    case 'auto':
      return copy.startingBrowser;
  }
}

/**
 * The transport a sign-in runs on. A request that names one keeps it; `auto`
 * becomes a device code when the browser callback is likely unreachable:
 * remote shells, non-text output, non-TTY/headless/dumb terminals, or
 * `--no-input`.
 */
function resolveLoginTransport(
  context: CliContext,
  requested: LoginTransport,
): LoginTransport {
  if (requested !== 'auto') return requested;
  const unreachable =
    context.outputFormat !== 'text' ||
    interactiveTerminalFailure(context) !== undefined ||
    // An SSH session (one of these set) probably cannot open a local
    // browser or receive a loopback callback.
    ['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY'].some((name) =>
      Boolean(cliEnvValue(name)),
    );
  return unreachable ? 'device' : 'auto';
}

/**
 * One subscription sign-in program for every OAuth provider, on the
 * transport `requested` resolves to in this terminal, announced with its
 * start line: a sign-in again to the stored `account` when given, else an
 * added account. Everything provider-specific is a catalog row; this file owns
 * only the terminal rendering of the start line and the two prompts. The command action or slash handler runs it,
 * where its cancellation signal (if any) becomes fiber interruption.
 */
export const signInCliSubscription = Effect.fn(
  'subscriptionLogin.signInCliSubscription',
)(function* (
  stores: SettingsStores,
  providerId: SubscriptionProviderId,
  requested: LoginTransport,
  context: CliContext,
  writeProgress: CliSignInProgress,
  account?: string,
) {
  const transport = resolveLoginTransport(context, requested);
  writeProgress(loginStartMessage(providerId, transport));
  const provider = subscriptionProvider(providerId);
  const { label, sessionName } = SUBSCRIPTION_AUTH_COPY[providerId];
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
        writeProgress(`${steps}\nWaiting for approval... (Ctrl-C cancels)`, {
          copy: verificationUrl,
        });
      }),
    // A device request reaches the browser flow only for a provider without
    // a device code (ChatGPT); the shell that asked for one cannot open a
    // browser, so the URL is printed.
    presentSignInUrl: (url) =>
      presentCliSignInUrl({
        writeProgress,
        displayName: label,
        sessionName,
        url,
        openBrowser: transport === 'auto',
      }).pipe(Effect.provideService(ChildProcessSpawner, spawner)),
  };

  return yield* provider.signIn({
    present,
    stores,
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
  const provider = subscriptionProvider(providerId);
  const key =
    account ??
    (yield* provider.getStatus().pipe(Effect.mapError(ensureError))).active
      ?.key;
  if (key === undefined) return undefined;
  return yield* provider.signOut(key).pipe(Effect.mapError(ensureError));
});
