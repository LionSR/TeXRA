import { it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { describe, expect } from 'vitest';

import { AppSignals } from '@texra-ai/worldline/plugins';
import {
  SubscriptionAccounts,
  type SubscriptionDeviceCodePrompt,
} from '@texra-ai/llm/node';
import { subscriptionProvider } from '@texra/controllers/modelAccess/subscriptionProviders';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';
import { makeFakeSettingsStores } from '@test/support/settingsStoresFake';

describe('subscription sign-in', () => {
  it.effect(
    'shows the Grok device code without attempting browser sign-in',
    () => {
      const codes: string[] = [];
      const account = {
        signInWithBrowser: () =>
          Effect.die('the browser was not the transport'),
        signInWithDeviceCode: (
          onPrompt: (
            prompt: SubscriptionDeviceCodePrompt,
          ) => Effect.Effect<void>,
        ) =>
          onPrompt({
            userCode: 'ABCD-EFGH',
            verificationUrl: 'https://accounts.example/device',
          }).pipe(Effect.map(() => ({ email: 'person@example.com' }))),
      };
      const accounts = Layer.succeed(SubscriptionAccounts)(
        // cast: the sign-in reads only the two transports of its account.
        {
          'xai-subscription': account,
        } as unknown as SubscriptionAccounts['Service'],
      );
      return Effect.gen(function* () {
        yield* subscriptionProvider('grok').signIn({
          stores: makeFakeSettingsStores().stores,
          present: {
            presentDeviceCode: (prompt) => {
              codes.push(prompt.userCode);
              return Effect.void;
            },
            presentSignInUrl: () =>
              Effect.die('the browser was not the transport'),
          },
        });
        expect(codes).toEqual(['ABCD-EFGH']);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(accounts, AppSignals.layer, noHttpClientLayer),
        ),
      );
    },
  );
});
