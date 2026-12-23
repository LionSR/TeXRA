import { Cause, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import { CliInvocation, failUsage } from '@cli/runtime/platform/cliContext';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { cliPlatform } from '@cli/runtime/platform/initPlatform';
import { writeErrorStderr } from '@cli/runtime/platform/logSinks';
import { cliProgressWriter, emitCliResult } from '@cli/runtime/platform/output';
import {
  signInCliSubscription,
  signOutCliSubscription,
} from '@cli/runtime/models/subscriptionLogin';
import {
  LOGIN_TRANSPORT_CONFLICT_MESSAGE,
  loginTransportOf,
  type LoginTransport,
} from '@cli/runtime/models/loginOptions';
import {
  signOutReport,
  switchReport,
  subscriptionAuthStatus,
  subscriptionProvider,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import {
  ACCOUNT_LIST,
  ACCOUNT_OUTCOME,
  SUBSCRIPTION_AUTH_COPY,
} from '@ui/copy/accountAuth';

import { boolFlag, cliCommand } from './cliCommand';

/**
 * Turn one network/auth call into a result the caller narrows with one
 * `if (!result.ok) return CliExitCode.ModelOrNetworkError;` line; a failure
 * (typed or defect) is already written to stderr. Scoped to just the call, so
 * success-path code such as payload emission still runs.
 */
const withCliAuthError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.matchCause({
      onFailure: (cause) => {
        writeErrorStderr(Cause.squash(cause));
        return { ok: false as const };
      },
      onSuccess: (value) => ({ ok: true as const, value }),
    }),
  );

/** The account a command names: its key, or its email when only one stored
 *  account has that email (accounts of several workspaces share one). */
const findAccount = (
  status: SubscriptionAuthStatus,
  name: string,
): SubscriptionAuthStatus['accounts'][number] | string => {
  const byKey = status.accounts.find((account) => account.key === name);
  if (byKey) return byKey;
  const [account, ...others] = status.accounts.filter(
    ({ email }) => email === name,
  );
  if (!account)
    return `No account "${name}" is signed in here. \`texra auth status\` lists them.`;
  return others.length === 0
    ? account
    : `Several accounts use ${name}. Name one by the key \`texra auth status\` lists.`;
};

/** The `account` argument of `use`, `logout` and `remove`. */
const accountArgument = Argument.String('account').pipe(
  Argument.withDescription(
    'The account: its email, or its key from `texra auth status`',
  ),
);

/** One provider's stored accounts, as `texra auth status` and a bare
 *  `texra auth <provider>` report them: the status every host's account
 *  surface shows. */
export const readAuthStatus = Effect.fn('subscriptionAuth.readAuthStatus')(
  function* (providerId: SubscriptionProviderId) {
    const { roots } = yield* cliPlatform;
    const copy = SUBSCRIPTION_AUTH_COPY[providerId];
    const status = yield* subscriptionAuthStatus(providerId, roots.config);
    // One line per account: its name, its key, and the badges Settings
    // shows beside it (in use, sign-in needed).
    const lines = status.accounts.map((account) =>
      [
        account.key === status.active?.key ? '*' : ' ',
        subscriptionAccountLabel(providerId, account),
        `(${account.key})`,
        account.key === status.active?.key ? ACCOUNT_LIST.inUse : '',
        account.signedIn ? '' : ACCOUNT_LIST.signInNeeded,
      ]
        .filter(Boolean)
        .join(' '),
    );
    return {
      status,
      record: { kind: `${providerId}-auth-status` as const, ...status },
      text:
        lines.length === 0
          ? ACCOUNT_OUTCOME.notSignedIn(copy.label)
          : [`${copy.label} accounts:`, ...lines].join('\n'),
    };
  },
);

/**
 * The shared skeleton of the `<provider> login|logout|use|remove`
 * command group for subscription OAuth providers (ChatGPT, Grok). A provider is named
 * by its id; its help text is the account copy every host shows
 * (`SUBSCRIPTION_AUTH_COPY`), and the control flow, output payloads, and
 * exit codes live here exactly once.
 */
export function defineSubscriptionAuthCommand(
  providerId: SubscriptionProviderId,
) {
  const copy = SUBSCRIPTION_AUTH_COPY[providerId];
  /** Registered ndjson discriminator. */
  const ndjsonKind = `${providerId}-auth` as const;

  /** The stored account `name` names, or the exit code after saying why
   *  it names none. */
  const resolveAccount = Effect.fn('subscriptionAuthCommand.resolveAccount')(
    function* (name: string) {
      const services = yield* cliPlatform;
      const status = yield* withCliAuthError(
        subscriptionAuthStatus(providerId, services.roots.config),
      );
      if (!status.ok) return CliExitCode.ModelOrNetworkError;
      const found = findAccount(status.value, name);
      if (typeof found === 'string') return yield* failUsage(found);
      return found;
    },
  );

  function runLogin(requested: LoginTransport, name: string | undefined) {
    return Effect.gen(function* () {
      const { context } = yield* CliInvocation;
      const writeProgress = yield* cliProgressWriter;
      const services = yield* cliPlatform;
      const target =
        name === undefined ? undefined : yield* resolveAccount(name);
      if (typeof target === 'number') return target;
      const signInResult = yield* withCliAuthError(
        signInCliSubscription(
          services.roots.config,
          providerId,
          requested,
          context,
          writeProgress,
          target?.key,
        ),
      );
      if (!signInResult.ok) return CliExitCode.ModelOrNetworkError;

      const account = signInResult.value;
      const payload = {
        authenticated: true,
        account: account.key,
        email: account.email ?? null,
        accountId: account.accountId ?? null,
        preferSubscription: true,
      };
      yield* emitCliResult({
        json: payload,
        ndjson: [{ kind: ndjsonKind, ...payload }],
        text: copy.signedInEnabled(account.label),
      });
      return undefined;
    });
  }

  const loginCommand = cliCommand('login', {
    description: copy.signInLabel,
    config: {
      device: boolFlag(
        'device',
        'For SSH or headless shells: show a one-time code (Grok) or print the sign-in link (ChatGPT)',
      ),
      noBrowser: boolFlag(
        'no-browser',
        'Print the loopback sign-in URL instead of opening a browser',
      ),
      account: Flag.String('account').pipe(
        Flag.withDescription(
          'Sign in again to this stored account (its email or key); without it, add an account',
        ),
        Flag.optional,
      ),
    },
    run: (_, flags) => {
      const transport = loginTransportOf(flags);
      return transport === 'conflict'
        ? failUsage(LOGIN_TRANSPORT_CONFLICT_MESSAGE)
        : runLogin(transport, Option.getOrUndefined(flags.account));
    },
  });

  const logoutCommand = cliCommand('logout', {
    description: `${copy.signOutLabel}: the account in use, or the one named`,
    config: { account: accountArgument.pipe(Argument.optional) },
    run: Effect.fn('subscriptionAuthCommand.run')(function* (_, input) {
      const name = Option.getOrUndefined(input.account);
      const target =
        name === undefined ? undefined : yield* resolveAccount(name);
      if (typeof target === 'number') return target;
      const signOutResult = yield* withCliAuthError(
        signOutCliSubscription(providerId, target?.key),
      );
      if (!signOutResult.ok) return CliExitCode.ModelOrNetworkError;
      const update = signOutResult.value;
      if (update === undefined) {
        const payload = { authenticated: false };
        yield* emitCliResult({
          json: payload,
          ndjson: [{ kind: ndjsonKind, ...payload }],
          text: ACCOUNT_OUTCOME.notSignedIn(copy.label),
        });
        return undefined;
      }
      const payload = {
        authenticated: update.nowUsing !== undefined,
        ...(update.nowUsing !== undefined && { nowUsing: update.nowUsing }),
      };
      const report = signOutReport(providerId, update);
      yield* emitCliResult({
        json: payload,
        ndjson: [{ kind: ndjsonKind, ...payload }],
        text: `${report.signedOut}\n${report.preference}`,
      });
      return undefined;
    }),
  });

  const useCommand = cliCommand('use', {
    description: `Bill new runs of ${copy.modelFamily} to another signed-in ${copy.label} account`,
    config: { account: accountArgument },
    run: Effect.fn('subscriptionAuthCommand.run')(function* (_, input) {
      const target = yield* resolveAccount(input.account);
      if (typeof target === 'number') return target;
      const result = yield* withCliAuthError(
        subscriptionProvider(providerId).switchTo(target.key),
      );
      if (!result.ok) return CliExitCode.ModelOrNetworkError;
      const payload = { account: target.key, label: result.value.label };
      yield* emitCliResult({
        json: payload,
        ndjson: [{ kind: ndjsonKind, ...payload }],
        text: switchReport(providerId, result.value),
      });
      return undefined;
    }),
  });

  const removeCommand = cliCommand('remove', {
    description: `Forget a signed-out ${copy.label} account`,
    config: { account: accountArgument },
    run: Effect.fn('subscriptionAuthCommand.run')(function* (_, input) {
      const target = yield* resolveAccount(input.account);
      if (typeof target === 'number') return target;
      const result = yield* withCliAuthError(
        subscriptionProvider(providerId).remove(target.key),
      );
      if (!result.ok) return CliExitCode.ModelOrNetworkError;
      const name = subscriptionAccountLabel(providerId, target);
      const payload = { removed: target.key };
      yield* emitCliResult({
        json: payload,
        ndjson: [{ kind: ndjsonKind, ...payload }],
        text: ACCOUNT_OUTCOME.removed(copy.label, name),
      });
      return undefined;
    }),
  });

  // A bare `texra auth <provider>` shows that provider's accounts.
  return cliCommand(providerId, {
    description: `${copy.signInLabel} to use ${copy.modelFamily}`,
    config: {},
    catchExitCode: CliExitCode.ModelOrNetworkError,
    run: Effect.fn('subscriptionAuthCommand.run')(function* () {
      const { status, record, text } = yield* readAuthStatus(providerId);
      yield* emitCliResult({ json: status, ndjson: [record], text });
    }),
  }).pipe(
    Command.withSubcommands([
      loginCommand,
      logoutCommand,
      useCommand,
      removeCommand,
    ]),
  );
}
