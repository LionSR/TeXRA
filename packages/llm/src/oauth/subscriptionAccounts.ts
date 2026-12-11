/**
 * The process's subscription accounts: one coordinator per subscription over
 * one secret store, keyed by the route that bills it.
 */
import { Cache, Context, Effect, Exit } from 'effect';
import type { HttpClient } from 'effect/http';

import {
  requestChatgptModels,
  type ChatgptModel,
} from './chatgpt/chatgptModels.js';

import {
  chatgptPolicy,
  type ChatgptSession,
} from './chatgpt/chatgptProvider.js';
import { SubscriptionOAuthCoordinator } from './SubscriptionOAuthCoordinator.js';
import { xaiPolicy, type XaiSession } from './xai/xaiProvider.js';
import type { CredentialStore } from '../providers/credentials.js';
import type {
  SubscriptionCoordinator,
  SubscriptionFailure,
} from './subscriptionCoordinator.js';
import type { ClientIdentity } from '../node.js';

/**
 * Each subscription's account (its stored session: status, refresh, sign-in
 * and sign-out), named by the route that bills it. Built once over the store
 * that holds the sessions, so every caller of one session shares its lock and
 * a rotated refresh token is spent once; another store is another set of
 * accounts, built with it. They sign in as `client`, the app they are built
 * for, which the binding of a subscription route reads too.
 */
export class SubscriptionAccounts extends Context.Service<
  SubscriptionAccounts,
  {
    readonly 'chatgpt-subscription': SubscriptionCoordinator<ChatgptSession>;
    readonly 'xai-subscription': SubscriptionCoordinator<XaiSession>;
    /** The picker catalog for the current ChatGPT account, in OpenAI's order. */
    readonly chatgptModels: Effect.Effect<
      readonly ChatgptModel[],
      SubscriptionFailure,
      HttpClient.HttpClient
    >;
    /** The app the accounts sign in as. */
    readonly client: ClientIdentity;
  }
>()('@texra-ai/llm/SubscriptionAccounts') {
  /** The accounts whose sessions `secrets` holds, signing in as `client`. */
  static make(
    secrets: CredentialStore,
    client: ClientIdentity,
  ): Effect.Effect<SubscriptionAccounts['Service']> {
    return Effect.gen(function* () {
      const chatgpt = yield* SubscriptionOAuthCoordinator.make(
        secrets,
        chatgptPolicy(client),
      );
      const xai = yield* SubscriptionOAuthCoordinator.make(
        secrets,
        xaiPolicy(client),
      );
      // A switched account or rotated token always gets a separate lookup.
      const models = yield* Cache.makeWith(requestChatgptModels, {
        capacity: 1,
        timeToLive: (result) =>
          Exit.isSuccess(result) ? '1 minute' : '10 seconds',
        requireServicesAt: 'lookup',
      });
      const chatgptModels = Effect.gen(function* () {
        const { accessToken } = yield* chatgpt.getFreshSession();
        return yield* Cache.get(models, accessToken).pipe(
          Effect.catchIf(
            (error) => error.status === 401,
            () =>
              chatgpt.refreshRejected(accessToken).pipe(
                Effect.andThen(chatgpt.getFreshSession()),
                Effect.flatMap((session) =>
                  Cache.get(models, session.accessToken),
                ),
              ),
          ),
        );
      });
      return {
        'chatgpt-subscription': chatgpt,
        'xai-subscription': xai,
        chatgptModels,
        client,
      };
    });
  }
}
