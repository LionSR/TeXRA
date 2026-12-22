import { Effect } from 'effect';
import { Command } from 'effect/cli';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  type SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';

import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';

import { CliExitCode } from '../runtime/platform/exitCodes';
import { emitCliResult } from '../runtime/platform/output';

import { cliCommand } from './_helpers/cliCommand';
import {
  defineSubscriptionAuthCommand,
  readAuthStatus,
} from './_helpers/subscriptionAuthCommand';

// One group per subscription provider, and every provider has one.
const PROVIDER_COMMANDS = {
  chatgpt: defineSubscriptionAuthCommand({
    providerId: 'chatgpt',
    loginPayloadExtras: (account) => ({
      accountId: account.accountId ?? null,
    }),
  }),
  grok: defineSubscriptionAuthCommand({ providerId: 'grok' }),
} as const satisfies Record<SubscriptionAuthProvider, unknown>;

const statusCommand = cliCommand('status', {
  description: 'Show the signed-in accounts of every provider',
  config: {},
  catchExitCode: CliExitCode.ModelOrNetworkError,
  run: Effect.fn('auth.status')(function* () {
    const reads = yield* Effect.forEach(
      SUBSCRIPTION_AUTH_PROVIDERS,
      (id) => Effect.map(readAuthStatus(id), (read) => ({ id, ...read })),
      { concurrency: 'unbounded' },
    );
    yield* emitCliResult({
      json: Object.fromEntries(reads.map(({ id, status }) => [id, status])),
      ndjson: reads.map(({ record }) => record),
      text: reads.map(({ text }) => text).join('\n'),
    });
  }),
});

// Every auth verb lives here. There is no TeXRA account to sign in to; a
// bare `texra auth` lists the groups.
export const authCommand = Command.make('auth').pipe(
  Command.withDescription(
    `Sign in with a ${SUBSCRIPTION_AUTH_PROVIDERS.map((provider) => SUBSCRIPTION_AUTH_COPY[provider].subscriptionLabel).join(' or ')}; check status`,
  ),
  Command.withSubcommands([
    statusCommand,
    PROVIDER_COMMANDS.chatgpt,
    PROVIDER_COMMANDS.grok,
  ]),
);
