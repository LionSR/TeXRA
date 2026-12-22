/**
 * Canonical catalog of the OAuth subscription providers: "Sign in with
 * ChatGPT" (OpenAI's token sharing) and "Sign in with Grok" (xAI). A row
 * holds everything but the presentation, which the host supplies as a
 * {@link SubscriptionSignInPresenter}; a third provider is one row here.
 *
 * Lives in the app rather than in `@texra-ai/llm` because a row binds a
 * sign-in flow to its model-layer routing preference, a setting the llm
 * package never reads; {@link subscriptionAuthStatus} joins the same two
 * facts for the settings views.
 */
import { Deferred, Effect, Schema } from 'effect';

import {
  type LoopbackSignInFailed,
  LoopbackTransportUnavailableError,
  SubscriptionAccounts,
  type SubscriptionAccountStatus,
  type SubscriptionCoordinator,
  type SubscriptionDeviceCodePrompt,
  type SubscriptionFailure,
  type SubscriptionSession,
  type SubscriptionSessionStatus,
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
  type SettingsStores,
  type ConfigWriteFailed,
  type StateWriteFailed,
  withLogChannel,
} from '@texra-ai/worldline/plugins';

const CHANNEL = 'subscriptionProviders';

/**
 * A provider's id, spelled once: the wire vocabulary in
 * `SUBSCRIPTION_AUTH_PROVIDERS` is the same set the catalog keys on.
 */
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
  readonly stores: SettingsStores;
  /** A stored account (its key) to sign in to again; absent: add one. */
  readonly account?: string | undefined;
}

/** One OAuth subscription provider, as every host consumes it. */
export interface SubscriptionProvider {
  /** Its words (name, session, models) are `SUBSCRIPTION_AUTH_COPY[id]`. */
  readonly id: SubscriptionProviderId;
  /**
   * The sign-in program: the OAuth flow, which makes the account it signs in
   * to the active one, then the provider's subscription preference turned
   * on, so its models route to that account. A host runs it at its own edge (command, IPC or message
   * handler), where its cancellation signal, if any, becomes fiber
   * interruption. Failures are the transports' own, or the preference
   * write's after a sign-in that succeeded; their `message` is the
   * user-facing text.
   */
  signIn(
    options: SubscriptionSignInOptions,
  ): Effect.Effect<
    SubscriptionAccount,
    | SubscriptionFailure
    | LoopbackTransportUnavailableError
    | LoopbackSignInFailed
    | Cancelled
    | SubscriptionSignInFailed,
    HttpClient.HttpClient | SubscriptionAccounts | AppSignals
  >;
  /**
   * The sign-out program, the mirror of `signIn`: `account` signed out (it
   * stays listed, to sign in to again), and when no other account of the
   * provider is signed in to take over, no account in use, so its models
   * stop routing to the plan; `modelAccessChanged` is announced however
   * the sign-out ends. A host runs it at its own edge; a failure is the
   * provider's own auth error or the secret store's rejection.
   */
  signOut(
    account: string,
  ): Effect.Effect<
    SubscriptionSignOutResult,
    SubscriptionFailure,
    SubscriptionAccounts | HttpClient.HttpClient | AppSignals
  >;
  /** Make `account` the active one, which the next run of the provider's
   *  models bills, and announce `modelAccessChanged`. A run already going
   *  keeps the account it started with. */
  switchTo(
    account: string,
  ): Effect.Effect<
    SubscriptionAccount,
    SubscriptionFailure,
    SubscriptionAccounts | AppSignals
  >;
  /** Forget a signed-out `account`, and announce `modelAccessChanged`. */
  remove(
    account: string,
  ): Effect.Effect<
    void,
    SubscriptionFailure,
    SubscriptionAccounts | AppSignals
  >;
  /**
   * The accounts and the active one. A store that cannot be read fails
   * rather than reading as signed out.
   */
  getStatus(): Effect.Effect<
    SubscriptionSessionStatus,
    SubscriptionFailure,
    SubscriptionAccounts
  >;
  /**
   * Persist the preference and announce `modelAccessChanged`, as a sign-in
   * does for the preference it writes. An `Effect`, like
   * every other write of a catalog-backed setting, so a host runs it at its own
   * edge and owns the failure.
   */
  setPreferSubscription(
    stores: SettingsStores,
    enabled: boolean,
  ): Effect.Effect<void, ConfigWriteFailed | StateWriteFailed, AppSignals>;
}

/** What a sign-out reports: the account signed out and the one that took
 *  over, when one did. */
interface SubscriptionSignOutResult {
  readonly account: string;
  readonly nowUsing?: string;
}

/** The account a provider's session is held in, named by its route. */
type AccountOf<Id extends SubscriptionProviderId> =
  SubscriptionAccounts['Service'][(typeof SUBSCRIPTION_ROUTES)[Id]];

/** A sign-in that could not finish: no transport this machine can use, a
 *  code that could not be shown, or
 *  an account signed in whose subscription could not be turned on. The
 *  message is the user-facing text. */
class SubscriptionSignInFailed extends Schema.TaggedError<SubscriptionSignInFailed>()(
  'SubscriptionSignInFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * Bind one provider's account to the shared sign-in flow. Two callers (the
 * catalog rows below); the flow it closes over is the whole point.
 */
function defineSubscriptionProvider<Id extends SubscriptionProviderId>(
  id: Id,
): SubscriptionProvider {
  const { label } = SUBSCRIPTION_AUTH_COPY[id];
  const preference = PLAN_SETTINGS[SUBSCRIPTION_ROUTES[id]];
  const account: Effect.Effect<
    AccountOf<Id>,
    never,
    SubscriptionAccounts
  > = Effect.map(
    SubscriptionAccounts,
    (accounts) => accounts[SUBSCRIPTION_ROUTES[id]],
  );
  /** Write the preference and say model access changed, so every launcher
   *  and status bar that shows a route reads it again. */
  const setPreference = (stores: SettingsStores, enabled: boolean) =>
    Settings.set(stores, preference, enabled).pipe(
      Effect.andThen(emitAppSignal('modelAccessChanged', undefined)),
    );

  /** `status` with its label. */
  const labelled = (
    status: SubscriptionAccountStatus,
  ): SubscriptionAccount => ({
    ...status,
    label: subscriptionAccountLabel(id, status),
  });

  const signIn = Effect.fn(`subscriptionProviders.${id}.signIn`)(function* (
    options: SubscriptionSignInOptions,
  ) {
    // Read as any provider's session: only the names are reported.
    const subscription: SubscriptionCoordinator<SubscriptionSession> =
      yield* account;
    const { present } = options;
    const notShown = yield* Deferred.make<never, SubscriptionSignInFailed>();
    const session = yield* subscription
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
    // The session is stored by now, so the change is announced whether
    // or not the preference write follows it, as the sign-out's is.
    yield* Settings.set(options.stores, preference, true).pipe(
      Effect.mapError(
        (cause) =>
          new SubscriptionSignInFailed({
            message: `Signed in with ${label}, but its subscription could not be turned on: ${toErrorMessage(cause)}`,
            cause,
          }),
      ),
      Effect.ensuring(emitAppSignal('modelAccessChanged', undefined)),
    );
    return labelled({
      key: session.account,
      email: session.email,
      accountId: session.accountId,
      signedIn: true,
    });
  });

  const signOut = Effect.fn(`subscriptionProviders.${id}.signOut`)(function* (
    key: string,
  ) {
    const coordinator = yield* account;
    const signedOut = (yield* coordinator.getStatus()).accounts.find(
      (stored) => stored.key === key,
    );
    yield* coordinator.signOut(key);
    const { active } = yield* coordinator.getStatus();
    const result: SubscriptionSignOutResult = {
      account: signedOut ? subscriptionAccountLabel(id, signedOut) : label,
    };
    // Another account took over: the plan keeps paying for the models.
    // With none, no account is in use and the plan is off.
    return active?.signedIn
      ? { ...result, nowUsing: subscriptionAccountLabel(id, active) }
      : result;
  });

  return Object.freeze({
    id,
    setPreferSubscription: setPreference,
    signIn,
    signOut: (key: string) =>
      signOut(key).pipe(
        // The local tokens are dropped even when ending the session at the
        // provider fails, so the change is announced however it ends.
        Effect.ensuring(emitAppSignal('modelAccessChanged', undefined)),
      ),
    switchTo: (key: string) =>
      Effect.gen(function* () {
        const coordinator = yield* account;
        yield* coordinator.switchTo(key);
        yield* emitAppSignal('modelAccessChanged', undefined);
        const { active } = yield* coordinator.getStatus();
        return labelled(active ?? { key, signedIn: true });
      }),
    remove: (key: string) =>
      Effect.flatMap(account, (coordinator) => coordinator.remove(key)).pipe(
        Effect.andThen(emitAppSignal('modelAccessChanged', undefined)),
      ),
    getStatus: () =>
      Effect.flatMap(account, (coordinator) => coordinator.getStatus()),
  });
}

/**
 * "Sign in with ChatGPT": Codex-eligible models then run on the user's
 * ChatGPT plan instead of an OpenAI API key, through OpenAI's token sharing.
 * The sign-in is browser-only: OpenAI's flow has no device code.
 */
const CHATGPT_PROVIDER = defineSubscriptionProvider('chatgpt');

/**
 * Experimental "Sign in with Grok": xAI models then run on the user's
 * SuperGrok / xAI account OAuth token instead of an xAI API key.
 */
const GROK_PROVIDER = defineSubscriptionProvider('grok');

/** Canonical catalog of OAuth subscription providers, shared by every host. */
const SUBSCRIPTION_PROVIDERS: Readonly<
  Record<SubscriptionProviderId, SubscriptionProvider>
> = Object.freeze({
  chatgpt: CHATGPT_PROVIDER,
  grok: GROK_PROVIDER,
});

/** Resolve a provider row by id. */
export function subscriptionProvider(
  id: SubscriptionProviderId,
): SubscriptionProvider {
  return SUBSCRIPTION_PROVIDERS[id];
}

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
  stores: SettingsStores,
): Effect.Effect<
  SubscriptionAuthStatus,
  SubscriptionFailure,
  SubscriptionAccounts
> {
  const provider = subscriptionProvider(providerId);
  return Effect.map(provider.getStatus(), (status) => ({
    accounts: status.accounts,
    ...(status.active && { active: status.active }),
    preferSubscription: Settings.getConfig(
      stores.config,
      PLAN_SETTINGS[SUBSCRIPTION_ROUTES[providerId]],
    ),
  }));
}

/**
 * Every subscription's {@link subscriptionAuthStatus}, keyed by its
 * provider: the record the settings views and the terminal's account
 * surfaces read. One field per provider, so a provider added to the wire
 * set without a status here fails to compile.
 */
export function subscriptionAuthStatuses(
  stores: SettingsStores,
): Effect.Effect<
  Readonly<Record<SubscriptionProviderId, SubscriptionAuthStatus>>,
  SubscriptionFailure,
  SubscriptionAccounts
> {
  return Effect.all(
    {
      chatgpt: subscriptionAuthStatus('chatgpt', stores),
      grok: subscriptionAuthStatus('grok', stores),
    },
    { concurrency: 'unbounded' },
  );
}
