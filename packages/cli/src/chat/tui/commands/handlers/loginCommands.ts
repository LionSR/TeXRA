import { Effect } from 'effect';

import {
  type AppSignals,
  type Secrets,
  type SettingsStores,
} from '@texra-ai/worldline/plugins';

import {
  toErrorMessage,
  SUBSCRIPTION_AUTH_PROVIDERS,
} from '@texra-ai/worldline/schemas';
import {
  signInCliSubscription,
  signOutCliSubscription,
} from '@cli/runtime/models/subscriptionLogin';
import { loadCliModelAccessLines } from '@cli/chat/tui/apiStatus';
import {
  LOGIN_TRANSPORT_CONFLICT_MESSAGE,
  parseChatLoginSlashArgs,
  type CliLoginSlashArgs,
  type CliLogoutTarget,
} from '@cli/runtime/models/loginOptions';
import {
  announceSignIn,
  signOutReport,
  subscriptionProvider,
  switchReport,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

import {
  type SlashCommandContext,
  type SlashCommandOutput,
  transcriptSlashCommandOutput,
} from './slashContext';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import type { HttpClient } from 'effect/http';

const CHAT_LOGIN_USAGE = [
  ...SUBSCRIPTION_AUTH_PROVIDERS.map(
    (provider) => `/login ${provider} [--no-browser] [--device]`,
  ),
  '/login status',
]
  .map((line, index) => `${index === 0 ? 'Usage: ' : '       '}${line}`)
  .join('\n');

export const loginFromChat = Effect.fn('loginFromChat')(function* (
  input: string,
  context: SlashCommandContext,
  output: SlashCommandOutput = transcriptSlashCommandOutput,
) {
  const args = parseChatLoginSlashArgs(input);
  if (!args) {
    output.setNotice(CHAT_LOGIN_USAGE);
    return;
  }

  if (args === 'conflict') {
    output.setNotice(LOGIN_TRANSPORT_CONFLICT_MESSAGE);
    return;
  }

  yield* loginWith(args, context, output);
});

/**
 * Sign in as a `/login` request asks, on the transport this terminal can
 * use for it, with a copyable progress writer; the sign-in also turns on
 * the subscription preference. The outcome is reported in the words every
 * surface uses.
 */
export function loginWith(
  args: CliLoginSlashArgs,
  context: SlashCommandContext,
  output: SlashCommandOutput,
) {
  return announceSignIn(
    args.target,
    signInCliSubscription(
      context.stores,
      args.target,
      args.transport,
      context.cliContext,
      output.writeProgress,
    ),
    (message) => Effect.sync(() => output.appendOutcome(message)),
  );
}

/**
 * The sign-out lines for one sign-out target. Every leg reports its failure
 * as a line instead of throwing, so one failed provider never hides the
 * others' outcomes — each failure becomes a line where its call finishes, on the typed
 * channel.
 */
const logoutLines = Effect.fn('loginCommands.logoutLines')(function* (
  target: CliLogoutTarget,
  stores: SettingsStores,
): Effect.fn.Return<
  readonly string[],
  never,
  Secrets | SubscriptionAccounts | HttpClient.HttpClient | AppSignals
> {
  // One provider's target is its account in use; `all` is every account
  // signed in. A status that cannot be read leaves the account in use, whose
  // sign-out then says why.
  const legs =
    target === 'all'
      ? (yield* Effect.forEach(SUBSCRIPTION_AUTH_PROVIDERS, (providerId) =>
          subscriptionProvider(providerId)
            .getStatus()
            .pipe(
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

  const overviewLines = yield* loadCliModelAccessLines(stores).pipe(
    Effect.match({
      onFailure: (error) => [toErrorMessage(error)],
      onSuccess: (overviewLines) => overviewLines,
    }),
  );
  return [...lines.flat(), ...overviewLines];
});

/** Make `account` the one `providerId`'s models bill, from the chat TUI. */
export const useAccountFromChat = Effect.fn('useAccountFromChat')(function* (
  providerId: SubscriptionProviderId,
  account: string,
  output: SlashCommandOutput = transcriptSlashCommandOutput,
) {
  const used = yield* subscriptionProvider(providerId).switchTo(account);
  output.appendOutcome(switchReport(providerId, used));
});

export const logoutFromChat = Effect.fn('logoutFromChat')(function* (
  target: CliLogoutTarget,
  stores: SettingsStores,
  output: SlashCommandOutput = transcriptSlashCommandOutput,
) {
  const lines = yield* logoutLines(target, stores);
  output.appendOutcome(lines.join('\n'));
});
