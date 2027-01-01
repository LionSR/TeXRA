import { Effect } from 'effect';

import type { ConfigProvider } from '@texra-ai/worldline/plugins';

import {
  toErrorMessage,
  SUBSCRIPTION_AUTH_PROVIDERS,
} from '@texra-ai/worldline/schemas';
import {
  signInCliSubscription,
  signOutCliSubscription,
} from '@cli/runtime/models/subscriptionLogin';
import { setTransientNotice } from '@cli/chat/tui/state/cliState';
import { loadCliModelAccessLines } from '@cli/chat/tui/apiStatus';
import {
  parseChatLoginSlashArgs,
  type CliLoginSlashArgs,
  type CliLogoutTarget,
} from '@cli/runtime/models/loginOptions';
import {
  announceSignIn,
  signOutReport,
  subscriptionCoordinator,
  switchReport,
  switchSubscriptionAccount,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

import {
  type SlashCommandContext,
  type SlashCommandEffect,
  type SlashCommandOutput,
  transcriptSlashCommandOutput,
} from './slashContext';

const CHAT_LOGIN_USAGE = [
  ...SUBSCRIPTION_AUTH_PROVIDERS.map(
    (provider) => `/login ${provider} [--no-browser]`,
  ),
  '/login status',
]
  .map((line, index) => `${index === 0 ? 'Usage: ' : '       '}${line}`)
  .join('\n');

export const loginFromChat = (
  input: string,
  context: SlashCommandContext,
): SlashCommandEffect => {
  const args = parseChatLoginSlashArgs(input);
  return args
    ? loginWith(args, context, transcriptSlashCommandOutput)
    : Effect.sync(() => setTransientNotice(CHAT_LOGIN_USAGE));
};

/**
 * Sign in as a `/login` request asks, with a copyable progress writer; the
 * sign-in also turns on the subscription preference. The outcome is reported
 * in the words every surface uses.
 */
export function loginWith(
  args: CliLoginSlashArgs,
  context: SlashCommandContext,
  output: SlashCommandOutput,
) {
  return announceSignIn(
    args.target,
    signInCliSubscription(
      context.cliContext.config,
      args.target,
      args.openBrowser,
      context.cliContext,
      output.writeProgress,
    ),
    (message) => Effect.sync(() => output.appendOutcome(message)),
  );
}

/** Sign out of `target`. Each account's failure is a line beside the others'
 *  outcomes. */
export const logoutFromChat = Effect.fn('logoutFromChat')(function* (
  target: CliLogoutTarget,
  config: ConfigProvider,
  output: SlashCommandOutput,
) {
  // One provider's target is its account in use; `all` is every account
  // signed in. A status that cannot be read leaves the account in use, whose
  // sign-out then says why.
  const legs =
    target === 'all'
      ? (yield* Effect.forEach(SUBSCRIPTION_AUTH_PROVIDERS, (providerId) =>
          subscriptionCoordinator(providerId).pipe(
            Effect.flatMap((coordinator) => coordinator.getStatus()),
            Effect.match({
              onFailure: () => [{ providerId, account: undefined }],
              onSuccess: (status) =>
                status.accounts
                  .filter((account) => account.signedIn)
                  .map((account) => ({ providerId, account: account.key })),
            }),
          ),
        )).flat()
      : [{ providerId: target, account: undefined }];
  const lines = yield* Effect.forEach(legs, ({ providerId, account }) => {
    const { label } = SUBSCRIPTION_AUTH_COPY[providerId];
    return signOutCliSubscription(providerId, account).pipe(
      Effect.match({
        onFailure: (error) => [
          ACCOUNT_OUTCOME.signOutFailedWithReason(label, toErrorMessage(error)),
        ],
        onSuccess: (update) => {
          if (update === undefined) return [ACCOUNT_OUTCOME.notSignedIn(label)];
          const report = signOutReport(providerId, update);
          return [report.signedOut, report.preference];
        },
      }),
    );
  });

  const overview = yield* loadCliModelAccessLines(config).pipe(
    Effect.catch((error) => Effect.succeed([toErrorMessage(error)])),
  );
  output.appendOutcome([...lines.flat(), ...overview].join('\n'));
});

/** Make `account` the one `providerId`'s models bill, from the chat TUI. */
export const useAccountFromChat = Effect.fn('useAccountFromChat')(function* (
  providerId: SubscriptionProviderId,
  account: string,
  output: SlashCommandOutput,
) {
  const used = yield* switchSubscriptionAccount(providerId, account);
  output.appendOutcome(switchReport(providerId, used));
});
