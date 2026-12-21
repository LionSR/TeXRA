import { strict as assert } from 'node:assert';

import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe } from 'vitest';

import { Secrets } from '@texra-ai/worldline/plugins';
import { createFakeUIHosts } from '@test/support/fakeUiPorts';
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
          createFakeUIHosts({ confirmResponses: [true] }).dialogs,
          'openai',
          'sk-xxxxxx',
        ),
      ).pipe(Effect.provide(Secrets.layer(secrets, HARNESS_APP.client)));

      assert.equal(yield* secrets.get('apiKey.openai'), undefined);
      assert.match(String(failure.cause), /looks like a placeholder/);
    }),
  );

  // Failure mode: a host stores a coding plan's key without saying what it
  // changes.
  it.effect("names a coding plan's switch where the host shows it", () =>
    Effect.gen(function* () {
      const { dialogs } = createFakeUIHosts();
      yield* commitProviderKey(
        dialogs,
        'kimiCode',
        'sk-kimi-code-test-key',
        'the switches page',
      ).pipe(
        Effect.provide(Secrets.layer(new FakeSecrets(), HARNESS_APP.client)),
      );

      assert.match(
        dialogs.notices.at(-1)?.message ?? '',
        /^Tip: the Kimi Code models use your subscription automatically\. '.+' in the switches page: /,
      );
    }),
  );
});
