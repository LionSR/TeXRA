import { it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { describe, expect } from 'vitest';

import { apiKeySecretName, SecretsFailed } from '@texra-ai/llm';
import { Secrets } from '@texra-ai/worldline/plugins';
import {
  fakeConfig,
  FakeSecrets,
  HARNESS_APP,
} from '@test/support/FakePlatform';
import { FakeHost, hostAppState } from '@test/support/testKernel';
import { withEnv } from '@test/support/testEnv';
import { resolveSetupLaunchModel } from '@texra/model/setupCredentialAccess';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';

/** A key store whose Anthropic key cannot be read; every other key is absent. */
class UnreadableAnthropicKey extends FakeSecrets {
  override get(key: string) {
    return key === apiKeySecretName('anthropic')
      ? Effect.fail(
          new SecretsFailed({
            message: 'keychain locked',
          }),
        )
      : super.get(key);
  }
}

describe('resolveSetupLaunchModel', () => {
  // An unreadable key is neither a credential nor its absence: answering
  // "no model" would send the user to add a key they already have.
  it.effect(
    'fails rather than answering "no model" when a key could not be read',
    () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          resolveSetupLaunchModel(fakeConfig()).pipe(
            Effect.provide(
              Layer.mergeAll(
                Secrets.layer(new UnreadableAnthropicKey(), HARNESS_APP.client),
                noHttpClientLayer,
                Layer.provide(hostAppState, FakeHost.layer()),
              ),
            ),
          ),
        );

        expect(error).toMatchObject({ _tag: 'StateReadFailed' });
      }).pipe(withEnv({})),
  );
});
