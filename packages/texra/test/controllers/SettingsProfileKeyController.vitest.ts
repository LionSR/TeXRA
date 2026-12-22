import { strict as assert } from 'node:assert';

import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe } from 'vitest';

import { Secrets } from '@texra-ai/worldline/plugins';
import { FakeSecrets } from '@test/support/FakePlatform';
import { commitProviderKey } from '@texra/controllers/settingsView/providerKeyActions';
import { HARNESS_APP } from '@test/support/FakePlatform';

describe('provider key actions', () => {
  // Failure mode: a host writes `sk-xxxxxx` into the secret store.
  it.effect('reports a placeholder key instead of storing it', () =>
    Effect.gen(function* () {
      const secrets = new FakeSecrets();
      const failure = yield* Effect.flip(
        commitProviderKey(
          {
            notify: () => Effect.void,
            confirm: () => Effect.succeed(true),
            input: () => Effect.succeed(undefined),
          },
          'openai',
          'sk-xxxxxx',
        ),
      ).pipe(Effect.provide(Secrets.layer(secrets, HARNESS_APP.client)));

      assert.equal(yield* secrets.get('apiKey.openai'), undefined);
      assert.match(String(failure.cause), /looks like a placeholder/);
    }),
  );
});
