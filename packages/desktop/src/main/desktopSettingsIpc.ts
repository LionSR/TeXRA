import { Effect, Stream, type Scope } from 'effect';

import type { SubscriptionDeviceCodePrompt } from '@texra-ai/llm/node';
import { formatError } from '@texra-ai/worldline/schemas';
import type { HostFailed } from '@texra/hosts/uiHosts';
import type { SettingsServerEnvelope } from '@texra/shared/settingsView/settingsViewMessages';
import { makeSettingsViewBody } from '@texra/controllers/settingsView/settingsViewBody';
import type { SettingsHostBindings } from '@texra/controllers/settingsView/settingsHostBindings';
import {
  subscriptionProvider,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices, ScopedFork } from '@texra-ai/worldline/host';
import type { DesktopSpawn } from './desktopWindows.js';

export interface DesktopSettingsIpcOptions {
  /** This window's half of the shared settings body; the subscription
   *  sign-in is built here. */
  readonly bindings: Omit<SettingsHostBindings, 'signInSubscription'>;
  /** How a subscription sign-in reaches the user: the loopback browser, and
   *  the device code shown when no browser can carry the callback. */
  readonly signInPresentation: {
    /** Fails rather than raising the window's own "could not open" dialog:
     *  the sign-in reports a missing browser itself and falls back to a
     *  device code. */
    openSubscriptionSignInUrl(url: string): Effect.Effect<void, HostFailed>;
    presentSubscriptionSignInUrl(
      url: string,
      providerId: SubscriptionProviderId,
    ): Effect.Effect<void, Error>;
    presentSubscriptionDeviceCode(
      prompt: SubscriptionDeviceCodePrompt,
      providerId: SubscriptionProviderId,
    ): Effect.Effect<void, Error>;
  };
  /** The roots of the project this settings surface serves. The desktop has
   *  no process-default roots, so they must be passed. */
  readonly roots: WorkspaceRoots;
  /** Runs this surface's background work on fibers of the scope it opens in. */
  readonly spawn: DesktopSpawn;
  /** Runs the view's commands on fibers of the window's scope, so a sign-in
   *  outlives a project switch. */
  readonly fork: ScopedFork<ProcessServices>;
  /** Post one message to the window's settings view. */
  readonly send: (message: SettingsServerEnvelope) => void;
}

type SettingsViewBody = Effect.Success<ReturnType<typeof makeSettingsViewBody>>;

export interface DesktopSettingsIpc extends Pick<
  SettingsViewBody,
  'signInSubscription'
> {
  /** Takes one message of the view the renderer shows. */
  readonly receive: Effect.Success<ReturnType<SettingsViewBody['serve']>>;
}

/**
 * The settings surface of one project: its view is served, and the body's
 * follower runs, in the caller's scope. It belongs to the window's project binding, not to the
 * process: the window opens again on macOS dock reactivation, so a server
 * that outlived its scope would post to a destroyed window's renderer.
 */
export function createDesktopSettingsIpc(
  options: DesktopSettingsIpcOptions,
): Effect.Effect<DesktopSettingsIpc, never, Scope.Scope | ProcessServices> {
  return Effect.gen(function* () {
    const { bindings, spawn, signInPresentation } = options;

    /**
     * Show the "other browser" link beside a browser sign-in already open,
     * reporting a failure in its own dialog and a dialog that fails too in the
     * log: failing to show it never aborts the sign-in.
     */
    const reportPresentation = (
      label: string,
      present: Effect.Effect<void, Error>,
    ) =>
      present.pipe(
        Effect.catch((failure) =>
          bindings.dialogs.notify(
            'error',
            formatError(SIGN_IN_PROMPT.presentFailed(label), failure),
          ),
        ),
      );

    const signInSubscription = (
      providerId: SubscriptionProviderId,
      account?: string,
    ) => {
      const provider = subscriptionProvider(providerId);
      const { label } = SUBSCRIPTION_AUTH_COPY[providerId];
      return provider.signIn({
        stores: options.roots,
        account,
        present: {
          presentDeviceCode: (prompt) =>
            signInPresentation.presentSubscriptionDeviceCode(
              prompt,
              providerId,
            ),
          presentSignInUrl: (url) =>
            signInPresentation
              .openSubscriptionSignInUrl(url)
              .pipe(
                Effect.andThen(
                  Effect.sync(() =>
                    spawn(
                      reportPresentation(
                        label,
                        signInPresentation.presentSubscriptionSignInUrl(
                          url,
                          providerId,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        },
      });
    };

    const body = yield* makeSettingsViewBody({
      // The approval policy is the project's persisted setting: the write
      // is the change, which this session and the service both read.
      roots: options.roots,
      fork: options.fork,
      bindings: {
        ...bindings,
        signInSubscription,
      },
    });

    yield* Effect.forkScoped(body.follow, { startImmediately: true });
    return {
      signInSubscription: body.signInSubscription,
      // The renderer opens its own dialog at a page, so main names none.
      receive: yield* body.serve(
        (message) => Effect.sync(() => options.send(message)),
        Stream.never,
      ),
    };
  });
}
