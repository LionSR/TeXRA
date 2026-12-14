import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { describe, expect } from 'vitest';

import { SubscriptionAccounts } from '@texra-ai/llm/node';

describe('xAI subscription session coordinator', () => {
  it.effect(
    'fails an unreadable stored account as fatal, and lists it as signed out',
    () =>
      Effect.gen(function* () {
        // An account record missing its required fields, and in use.
        const values = new Map([
          ['auth.xai-grok.account.k1', JSON.stringify({ accessToken: 'only' })],
          ['auth.xai-grok.active', 'k1'],
        ]);
        const accounts = yield* SubscriptionAccounts.make(
          {
            get: (key) => Effect.succeed(values.get(key)),
            set: () => Effect.void,
            delete: () => Effect.void,
            listStoredKeys: () => Effect.succeed([...values.keys()]),
          },
          { name: 'Synthetic', id: 'synthetic' },
        );
        const grok = accounts['xai-subscription'];
        const failure = yield* Effect.flip(grok.getFreshSession()).pipe(
          Effect.provide(FetchHttpClient.layer),
        );
        expect(failure).toMatchObject({
          _tag: 'SubscriptionOAuthError',
          kind: 'fatal',
        });
        expect(yield* grok.getStatus()).toEqual({
          accounts: [{ key: 'k1', signedIn: false }],
          active: { key: 'k1', signedIn: false },
        });
      }),
  );
});
