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
  subscriptionAuthStatus,
  subscriptionProvider,
  type SubscriptionAccount,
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
  const byEmail = status.accounts.filter((account) => account.email === name);
  if (byEmail.length === 1) return byEmail[0];
  return byEmail.length === 0
    ? `No account "${name}" is signed in here. \`status\` lists them.`
    : `Several accounts use ${name}. Name one by the key \`status\` lists.`;
};

/** The `account` argument of `use`, `logout` and `remove`. */
const accountArgument = Argument.String('account').pipe(
  Argument.withDescription('The account: its email, or its key from `status`'),
);

interface DefineSubscriptionAuthCommandOptions {
  readonly providerId: SubscriptionProviderId;
  /**
   * Provider-specific login payload fields (Codex carries `accountId`; Grok
   * does not). Kept as explicit configuration so the difference stays visible
   * instead of drifting inside two copied payload builders.
   */
  readonly loginPayloadExtras?: (
    account: SubscriptionAccount,
  ) => Record<string, unknown>;
}

/**
 * The shared skeleton of the `<provider> login|logout|use|remove|status`
 * command group for subscription OAuth providers (ChatGPT, Grok). Each provider supplies
 * its runtime bindings; its help text is the account copy every host shows
 * (`SUBSCRIPTION_AUTH_COPY`), and the control flow, output payloads, and
 * exit codes live here exactly once.
 */
export function defineSubscriptionAuthCommand(
  options: DefineSubscriptionAuthCommandOptions,
) {
  const copy = SUBSCRIPTION_AUTH_COPY[options.providerId];
  /** Registered ndjson discriminator; the status record appends '-status'. */
  const ndjsonKind = `${options.providerId}-auth` as const;

  /** The stored account `name` names, or the exit code after saying why
   *  it names none. */
  const resolveAccount = Effect.fn('subscriptionAuthCommand.resolveAccount')(
    function* (name: string) {
      const services = yield* cliPlatform;
      const status = yield* withCliAuthError(
        subscriptionAuthStatus(options.providerId, services.roots),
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
          services.roots,
          options.providerId,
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
        ...options.loginPayloadExtras?.(account),
        preferSubscription: true,
      };
      yield* emitCliResult({
        json: payload,
        ndjson: { kind: ndjsonKind, ...payload },
        text: copy.signedInEnabled(account.label),
      });
    });
  }

  const loginCommand = cliCommand('login', {
    description: copy.signInLabel,
    config: {
      device: boolFlag(
        'device',
        'Sign in with a one-time code (best for SSH or headless shells)',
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
      const services = yield* cliPlatform;
      const name = Option.getOrUndefined(input.account);
      const target =
        name === undefined ? undefined : yield* resolveAccount(name);
      if (typeof target === 'number') return target;
      const signOutResult = yield* withCliAuthError(
        signOutCliSubscription(services.roots, options.providerId, target?.key),
      );
      if (!signOutResult.ok) return CliExitCode.ModelOrNetworkError;
      const update = signOutResult.value;
      if (update === undefined) {
        const payload = { authenticated: false };
        yield* emitCliResult({
          json: payload,
          ndjson: { kind: ndjsonKind, ...payload },
          text: ACCOUNT_OUTCOME.notSignedIn(copy.label),
        });
        return;
      }
      const payload = {
        authenticated: update.nowUsing !== undefined,
        ...(update.nowUsing !== undefined
          ? { nowUsing: update.nowUsing }
          : { preferSubscription: update.preferenceError ? null : false }),
        ...(update.preferenceError
          ? { preferenceError: update.preferenceError }
          : {}),
      };
      const report = signOutReport(options.providerId, update);
      yield* emitCliResult({
        json: payload,
        ndjson: { kind: ndjsonKind, ...payload },
        text: `${report.signedOut}\n${report.preference}`,
      });
    }),
  });

  const useCommand = cliCommand('use', {
    description: `Bill new runs of ${copy.modelFamily} to another signed-in ${copy.label} account`,
    config: { account: accountArgument },
    run: Effect.fn('subscriptionAuthCommand.run')(function* (_, input) {
      const target = yield* resolveAccount(input.account);
      if (typeof target === 'number') return target;
      const result = yield* withCliAuthError(
        subscriptionProvider(options.providerId).switchTo(target.key),
      );
      if (!result.ok) return CliExitCode.ModelOrNetworkError;
      const payload = { account: target.key, label: result.value.label };
      yield* emitCliResult({
        json: payload,
        ndjson: { kind: ndjsonKind, ...payload },
        text: ACCOUNT_OUTCOME.nowUsing(
          copy.subscriptionLabel,
          result.value.label,
        ),
      });
    }),
  });

  const removeCommand = cliCommand('remove', {
    description: `Forget a signed-out ${copy.label} account`,
    config: { account: accountArgument },
    run: Effect.fn('subscriptionAuthCommand.run')(function* (_, input) {
      const target = yield* resolveAccount(input.account);
      if (typeof target === 'number') return target;
      const result = yield* withCliAuthError(
        subscriptionProvider(options.providerId).remove(target.key),
      );
      if (!result.ok) return CliExitCode.ModelOrNetworkError;
      const name = subscriptionAccountLabel(options.providerId, target);
      const payload = { removed: target.key };
      yield* emitCliResult({
        json: payload,
        ndjson: { kind: ndjsonKind, ...payload },
        text: ACCOUNT_OUTCOME.removed(copy.label, name),
      });
    }),
  });

  const status = {
    config: {},
    run: Effect.fn('subscriptionAuthCommand.run')(function* () {
      const services = yield* cliPlatform;
      // The status every host's account surface shows: the session and
      // whether the subscription is the preferred route.
      const statusResult = yield* withCliAuthError(
        subscriptionAuthStatus(options.providerId, services.roots),
      );
      if (!statusResult.ok) return CliExitCode.ModelOrNetworkError;
      const status = statusResult.value;
      // One line per account: its name, its key, and whether it is in use
      // or signed out.
      const lines = status.accounts.map((account) =>
        [
          account.key === status.active?.key ? '*' : ' ',
          subscriptionAccountLabel(options.providerId, account),
          `(${account.key})`,
          account.key === status.active?.key ? ACCOUNT_LIST.inUse : '',
          account.signedIn ? '' : '· signed out',
        ]
          .filter(Boolean)
          .join(' '),
      );
      yield* emitCliResult({
        json: status,
        ndjson: { kind: `${ndjsonKind}-status`, ...status },
        text:
          lines.length === 0
            ? ACCOUNT_OUTCOME.notSignedIn(copy.label)
            : [`${copy.label} accounts:`, ...lines].join('\n'),
      });
    }),
  };

  // A bare `texra auth <provider>` is its `status`.
  return cliCommand(options.providerId, {
    description: `${copy.signInLabel} to use ${copy.modelFamily}`,
    ...status,
  }).pipe(
    Command.withSubcommands([
      loginCommand,
      logoutCommand,
      useCommand,
      removeCommand,
      cliCommand('status', {
        description: `Show ${copy.subscriptionLabel} sign-in status`,
        ...status,
      }),
    ]),
  );
}
