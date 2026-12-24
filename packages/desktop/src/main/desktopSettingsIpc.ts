import { Effect, Stream, type Scope } from 'effect';

import type { SettingsServerEnvelope } from '@texra/shared/settingsView/settingsViewMessages';
import { makeSettingsViewBody } from '@texra/controllers/settingsView/settingsViewBody';
import type { SettingsHostBindings } from '@texra/controllers/settingsView/settingsHostBindings';
import {
  subscriptionProvider,
  type SubscriptionProviderId,
  type SubscriptionSignInPresenter,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices, ScopedFork } from '@texra-ai/worldline/host';

export interface DesktopSettingsIpcOptions {
  /** This window's half of the shared settings body; the subscription
   *  sign-in is built here. */
  readonly bindings: Omit<SettingsHostBindings, 'signInSubscription'>;
  /** How a provider's sign-in reaches the user. */
  readonly signInPresenter: (
    providerId: SubscriptionProviderId,
  ) => SubscriptionSignInPresenter;
  /** The roots of the project this settings surface serves. The desktop has
   *  no process-default roots, so they must be passed. */
  readonly roots: WorkspaceRoots;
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
    const body = yield* makeSettingsViewBody({
      // The approval policy is the project's persisted setting: the write
      // is the change, which this session and the service both read.
      roots: options.roots,
      fork: options.fork,
      bindings: {
        ...options.bindings,
        signInSubscription: (providerId, account) =>
          subscriptionProvider(providerId).signIn({
            config: options.roots.config,
            account,
            present: options.signInPresenter(providerId),
          }),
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
