import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe, expect } from 'vitest';

import {
  apiKeySecretName,
  hasUsableApiKey,
  apiKey,
  SecretsFailed,
} from '@texra-ai/llm';

import { FakeSecrets } from '@test/support/FakePlatform';
import { withEnv } from '@test/support/testEnv';

describe('API provider key resolution', () => {
  it.effect(
    'falls through blank stored values to a usable environment key',
    () =>
      Effect.gen(function* () {
        const secrets = new FakeSecrets({
          [apiKeySecretName('openai')]: '   ',
        });

        expect((yield* apiKey(secrets, 'openai')).origin).toBe('env');
        expect(yield* hasUsableApiKey(secrets, 'openai')).toBe(true);
      }).pipe(withEnv({ OPENAI_API_KEY: '  from-env  ' })),
  );

  it.effect(
    'propagates credential-store read failures to execution callers',
    () =>
      Effect.gen(function* () {
        const readFailure = new SecretsFailed({
          message: 'credential store unavailable',
        });
        const secrets = Object.assign(new FakeSecrets(), {
          get: () => Effect.fail(readFailure),
        });

        expect(yield* Effect.flip(apiKey(secrets, 'openai'))).toBe(readFailure);
      }).pipe(withEnv({})),
  );
});
