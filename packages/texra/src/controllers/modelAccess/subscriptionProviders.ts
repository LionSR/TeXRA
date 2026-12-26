/**
 * Accounts of the OAuth subscriptions: "Sign in with ChatGPT" (OpenAI's token
 * sharing) and "Sign in with Grok" (xAI). Each operation takes the provider's
 * id; its words are `SUBSCRIPTION_AUTH_COPY[id]`, and the host supplies how a
 * sign-in is shown as a {@link SubscriptionSignInPresenter}.
 *
 * Lives in the app rather than in `@texra-ai/llm` because a sign-in turns on
 * the provider's routing preference, a setting the llm package never reads;
 * {@link subscriptionAuthStatus} joins the same two facts for the settings
 * views.
 */
import { Deferred, Effect, Schema } from 'effect';

import type { PlanRoute } from '@texra-ai/llm';
import {
  LoopbackTransportUnavailableError,
  SubscriptionAccounts,
  type SubscriptionAccountStatus,
  type SubscriptionCoordinator,
  type SubscriptionDeviceCodePrompt,
  type SubscriptionFailure,
  type SubscriptionSession,
} from '@texra-ai/llm/node';
import {
  Cancelled,
  formatError,
  PLAN_SETTINGS,
  SUBSCRIPTION_ROUTES,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import type { HostFailed } from '@texra/hosts/uiHosts';
import {
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import type { SUBSCRIPTION_AUTH_PROVIDERS } from '@texra-ai/worldline/schemas';
import type { HttpClient } from 'effect/http';
import {
  ACCOUNT_OUTCOME,
  SIGN_IN_PROMPT,
  SUBSCRIPTION_AUTH_COPY,
} from '@ui/copy/accountAuth';
import {
  emitAppSignal,
  Settings,
  type AppSignals,
  type ConfigProvider,
  type ConfigWriteFailed,
  withLogChannel,
} from '@texra-ai/worldline/plugins';

const CHANNEL = 'subscriptionProviders';

/** A subscription provider's id. */
export type SubscriptionProviderId =
  (typeof SUBSCRIPTION_AUTH_PROVIDERS)[number];

/**
 * The only host-specific half of a subscription sign-in: how this host shows
 * the user the two things an OAuth flow can ask of them.
 */
export interface SubscriptionSignInPresenter {
  /**
   * Show the one-time code and where to enter it. Runs once, on a child fiber
   * beside the poll loop: the flow does not wait for it and interrupts it when
   * the sign-in ends. A code that could not be shown ends the sign-in, which
   * nobody could approve.
   */
  presentDeviceCode(
    prompt: SubscriptionDeviceCodePrompt,
  ): Effect.Effect<void, Error>;
  /**
   * Show (and normally open) the loopback consent URL. The program runs to
   * completion before the callback wait begins, so a host may block on a
   * browser-choice dialog. Fail with `Cancelled` to cancel the sign-in, and
   * with `HostFailed` when the URL could not be handed to a browser (the
   * open failed, or the copy for another browser did).
   */
  presentSignInUrl(url: string): Effect.Effect<void, Cancelled | HostFailed>;
}

/** Where a device-code prompt sends the user: the URL that already carries
 *  the code when the provider gives one. */
export const verificationTarget = (
  prompt: SubscriptionDeviceCodePrompt,
): string => prompt.verificationUrlComplete ?? prompt.verificationUrl;

/**
 * A windowed host's device-code prompt. The code is copied before the prompt
 * shows, since the prompt closes on any button; a failed copy is logged and
 * the steps then do not call the code copied. A page that does not open
 * brings the prompt back, as the code still works in any browser.
 */
export const showDeviceCode = Effect.fn('showDeviceCode')(function* (
  displayName: string,
  prompt: SubscriptionDeviceCodePrompt,
  host: {
    copy(text: string): Effect.Effect<void, HostFailed>;
    /** Show the steps under `heading`, null the first time; whether the
     *  person asks to open the page. */
    ask(
      heading: string | null,
      steps: string,
    ): Effect.Effect<boolean, HostFailed>;
    open(url: string): Effect.Effect<void, HostFailed>;
  },
) {
  const copied = yield* host.copy(prompt.userCode).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.logWarning(
        SIGN_IN_PROMPT.codeCopyFailed(displayName, error.message),
      ).pipe(withLogChannel(CHANNEL), Effect.as(false)),
    ),
  );
  const steps = SIGN_IN_PROMPT.deviceCodeSteps(displayName, prompt, copied);
  let heading: string | null = null;
  while (yield* host.ask(heading, steps)) {
    const opened = yield* host.open(verificationTarget(prompt)).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning(error.message).pipe(
          withLogChannel(CHANNEL),
          Effect.as(false),
        ),
      ),
    );
    if (opened) return;
    heading = SIGN_IN_PROMPT.pageNotOpened;
  }
});

/** One account of a subscription, host-neutral. */
export interface SubscriptionAccount extends SubscriptionAccountStatus {
  /** Provider-worded label: the email, the account id, or a generic fallback. */
  readonly label: string;
}

interface SubscriptionSignInOptions {
  readonly present: SubscriptionSignInPresenter;
  /** Where the sign-in turns on the provider's subscription preference. */
  readonly config: ConfigProvider;
  /** A stored account (its key) to sign in to again; undefined: add one. */
  readonly account: string | undefined;
}

/** What a sign-out reports: the account signed out and the one that took
 *  over, when one did. */
interface SubscriptionSignOutResult {
  readonly account: string;
  readonly nowUsing?: string;
}

/** A sign-in that could not finish: no transport this machine can use, a
 *  code that could not be shown, or
 *  an account signed in whose subscription could not be turned on. The
 *  message is the user-facing text. */
class SubscriptionSignInFailed extends Schema.TaggedError<SubscriptionSignInFailed>()(
  'SubscriptionSignInFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** The stored accounts of `id`, which sign-ins and sign-outs change. */
export const subscriptionCoordinator = (
  id: SubscriptionProviderId,
): Effect.Effect<
  SubscriptionCoordinator<SubscriptionSession>,
  never,
  SubscriptionAccounts
> =>
  Effect.map(
    SubscriptionAccounts,
    (accounts) => accounts[SUBSCRIPTION_ROUTES[id]],
  );

/** Write whether `plan` pays for its provider's models, or its default for
 *  `null`, and say model access changed, so every launcher and status bar
 *  that shows a route reads it again, even when the settings view that asked
 *  closes during the write. */
export const writePlanPreference = (
  config: ConfigProvider,
  plan: PlanRoute,
  enabled: boolean | null,
): Effect.Effect<void, ConfigWriteFailed, AppSignals> =>
  (enabled === null
    ? Settings.reset(config, PLAN_SETTINGS[plan])
    : Settings.set(config, PLAN_SETTINGS[plan], enabled)
  ).pipe(
    Effect.andThen(emitAppSignal('modelAccessChanged', undefined)),
    Effect.uninterruptible,
  );

/** `status` with its label. */
const labelled = (
  id: SubscriptionProviderId,
  status: SubscriptionAccountStatus,
): SubscriptionAccount => ({
  ...status,
  label: subscriptionAccountLabel(id, status),
});

/**
 * Sign in to `id`: the OAuth flow, which makes the account it signs in to the
 * active one, then the provider's subscription preference turned on, so its
 * models route to that account. Failures are the transports' own, or the
 * preference write's after a sign-in that succeeded; their `message` is the
 * user-facing text.
 */
export const signInSubscription = Effect.fn('subscriptionProviders.signIn')(
  function* (id: SubscriptionProviderId, options: SubscriptionSignInOptions) {
    const { label } = SUBSCRIPTION_AUTH_COPY[id];
    const { present } = options;
    const coordinator = yield* subscriptionCoordinator(id);
    const notShown = yield* Deferred.make<never, SubscriptionSignInFailed>();
    const session = yield* coordinator
      .signIn(
        {
          // Show the code alongside the poll. Cancelling the flow closes it.
          device: (prompt) =>
            present.presentDeviceCode(prompt).pipe(
              Effect.catch((cause) =>
                Deferred.fail(
                  notShown,
                  new SubscriptionSignInFailed({
                    message: formatError(
                      SIGN_IN_PROMPT.presentFailed(label),
                      cause,
                    ),
                    cause,
                  }),
                ),
              ),
              Effect.forkChild,
              Effect.asVoid,
            ),
          browser: (url) =>
            present.presentSignInUrl(url).pipe(
              Effect.catchTag('HostFailed', (failure) =>
                Effect.fail(
                  new LoopbackTransportUnavailableError({
                    message: `Could not open a browser for ${label} sign-in (${failure.member} failed).`,
                  }),
                ),
              ),
            ),
        },
        options.account,
      )
      .pipe(Effect.raceFirst(Deferred.await(notShown)));
    yield* writePlanPreference(
      options.config,
      SUBSCRIPTION_ROUTES[id],
      true,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new SubscriptionSignInFailed({
            message: `Signed in with ${label}, but its subscription could not be turned on: ${toErrorMessage(cause)}`,
            cause,
          }),
      ),
    );
    return labelled(id, {
      key: session.account,
      email: session.email,
      accountId: session.accountId,
      signedIn: true,
    });
  },
);

/**
 * Sign `account` of `id` out: it stays listed, to sign in to again, and when
 * no other account of the provider is signed in to take over, no account is
 * in use, so its models stop routing to the plan.
 */
export const signOutSubscription = Effect.fn('subscriptionProviders.signOut')(
  function* (
    id: SubscriptionProviderId,
    account: string,
  ): Effect.fn.Return<
    SubscriptionSignOutResult,
    SubscriptionFailure,
    SubscriptionAccounts | HttpClient.HttpClient
  > {
    const coordinator = yield* subscriptionCoordinator(id);
    const signedOut = (yield* coordinator.getStatus()).accounts.find(
      (stored) => stored.key === account,
    );
    yield* coordinator.signOut(account);
    const { active } = yield* coordinator.getStatus();
    return {
      account: signedOut
        ? subscriptionAccountLabel(id, signedOut)
        : SUBSCRIPTION_AUTH_COPY[id].label,
      // Another account took over: the plan keeps paying for the models.
      // With none, no account is in use and the plan is off.
      ...(active?.signedIn && {
        nowUsing: subscriptionAccountLabel(id, active),
      }),
    };
  },
);

/** Make `account` the active one, which the next run of `id`'s models bills.
 *  A run already going keeps the account it started with. */
export const switchSubscriptionAccount = Effect.fn(
  'subscriptionProviders.switchAccount',
)(function* (id: SubscriptionProviderId, account: string) {
  const coordinator = yield* subscriptionCoordinator(id);
  yield* coordinator.switchTo(account);
  const { active } = yield* coordinator.getStatus();
  return labelled(id, active ?? { key: account, signedIn: true });
});

/**
 * What a finished sign-out reports, in the words every surface uses: that
 * the account is signed out, then which account took over, or that the plan
 * no longer pays for its models.
 */
export function signOutReport(
  providerId: SubscriptionProviderId,
  result: SubscriptionSignOutResult,
): { readonly signedOut: string; readonly preference: string } {
  const { label, subscriptionLabel, modelFamily } =
    SUBSCRIPTION_AUTH_COPY[providerId];
  return {
    signedOut: ACCOUNT_OUTCOME.signedOutOf(label, result.account),
    preference:
      result.nowUsing !== undefined
        ? ACCOUNT_OUTCOME.nowUsing(subscriptionLabel, result.nowUsing)
        : ACCOUNT_OUTCOME.planDisabled(subscriptionLabel, modelFamily),
  };
}

/** What a finished account switch reports, in the words every surface
 *  uses: the account `providerId`'s plan now bills. */
export function switchReport(
  providerId: SubscriptionProviderId,
  used: { readonly label: string },
): string {
  return ACCOUNT_OUTCOME.nowUsing(
    SUBSCRIPTION_AUTH_COPY[providerId].subscriptionLabel,
    used.label,
  );
}

/**
 * Run a subscription sign-in and tell the user how it ended, in the words
 * every surface uses: `notice` shows the signed-in sentence, and a user who
 * backed out of the host's prompt is told nothing, since nothing failed.
 * Any other failure is the caller's to show, under
 * `ACCOUNT_OUTCOME.signInFailed`.
 */
export function announceSignIn<E, R, R2>(
  providerId: SubscriptionProviderId,
  signIn: Effect.Effect<{ readonly label: string }, E, R>,
  notice: (message: string) => Effect.Effect<unknown, never, R2>,
): Effect.Effect<void, E, R | R2> {
  return signIn.pipe(
    Effect.flatMap((account) =>
      notice(SUBSCRIPTION_AUTH_COPY[providerId].signedInEnabled(account.label)),
    ),
    Effect.asVoid,
    Effect.catchIf(
      (error) => error instanceof Cancelled,
      () => Effect.void,
    ),
  );
}

/**
 * The subscription sign-in status as every host reports it: the accounts,
 * the active one, and the current routing preference. One composer, so the settings
 * views post, and `texra auth status` prints, the identical
 * payload (the wire shape is validated by `SubscriptionAuthStatusSchema` at
 * each view's boundary).
 */
export function subscriptionAuthStatus(
  providerId: SubscriptionProviderId,
  config: ConfigProvider,
): Effect.Effect<
  SubscriptionAuthStatus,
  SubscriptionFailure,
  SubscriptionAccounts
> {
  return Effect.gen(function* () {
    const coordinator = yield* subscriptionCoordinator(providerId);
    const { accounts, active } = yield* coordinator.getStatus();
    return {
      accounts,
      ...(active && { active }),
      preferSubscription: Settings.get(
        config,
        PLAN_SETTINGS[SUBSCRIPTION_ROUTES[providerId]],
      ),
    };
  });
}

/**
 * Every subscription's {@link subscriptionAuthStatus}, keyed by its
 * provider: the record the settings views and the terminal's account
 * surfaces read. One field per provider, so a provider added to the wire
 * set without a status here fails to compile.
 */
export function subscriptionAuthStatuses(
  config: ConfigProvider,
): Effect.Effect<
  Readonly<Record<SubscriptionProviderId, SubscriptionAuthStatus>>,
  SubscriptionFailure,
  SubscriptionAccounts
> {
  return Effect.all(
    {
      chatgpt: subscriptionAuthStatus('chatgpt', config),
      grok: subscriptionAuthStatus('grok', config),
    },
    { concurrency: 'unbounded' },
  );
}
