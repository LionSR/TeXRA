import { it } from '@effect/vitest';
import { describe, expect } from 'vitest';
import { Context, Effect, Layer } from 'effect';

import {
  apiKeySecretName,
  decideModelRoute,
  isUnservedModel,
  MODEL_CONFIGS,
  OWN_KEY_ROUTE_FACTS,
} from '@texra-ai/llm';
import { modelOptionsFor } from '@texra-ai/worldline/host';
import { Secrets } from '@texra-ai/worldline/plugins';
import { isModelOptionAvailable } from '@texra-ai/worldline/schemas';
import { SETUP_MODEL_BY_PROVIDER } from '@texra/model/setupModelDefaults';
import { CURATED_MODELS } from '@texra/model/curatedModels';
import { FakeHost } from '@test/support/testKernel';
import { modelOptionsFrom } from '@texra/model/modelOptions';
import { MODEL_SELECTION_KEY } from '@model/computeModelOptions';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';

const GPT55 = 'openai/gpt-5.5-2026-04-23';
const KIMI_CODING = 'moonshot/kimi-for-coding';

const OPENAI_KEY_SECRETS = { [apiKeySecretName('openai')]: 'sk-openai' };

/** A persisted selection with exactly `models` enabled. */
function onlyEnabled(models: readonly string[]) {
  return {
    enabledExtras: models,
    disabledDefaults: CURATED_MODELS.filter((model) => !models.includes(model)),
  };
}

/** The host's options for `models`, over its secret store. */
const readHostModelOptions = (
  host: Context.Service.Shape<typeof FakeHost>,
  models: readonly string[],
) =>
  modelOptionsFor(host.roots).pipe(
    Effect.flatMap((read) =>
      models === undefined ? read.enabled : read.named(models),
    ),
    Effect.provide(
      Layer.merge(
        Secrets.layer(host.secrets, host.app.client),
        noHttpClientLayer,
      ),
    ),
  );

/** Build, for the test, a host with the access state the case needs. */
function installAccessPlatform(options: {
  secrets?: Record<string, string>;
  config?: Record<string, unknown>;
}) {
  return Layer.build(
    FakeHost.layer({
      config: options.config,
      globalState: { [MODEL_SELECTION_KEY.key]: onlyEnabled([GPT55]) },
      secrets: options.secrets ?? OPENAI_KEY_SECRETS,
    }),
  ).pipe(Effect.map((context) => Context.get(context, FakeHost)));
}

describe('model catalogue direct-route key ownership', () => {
  it('assigns every servable direct route to an API-key provider', () => {
    for (const [modelId, config] of Object.entries(MODEL_CONFIGS)) {
      if (isUnservedModel(config)) continue;
      const route = decideModelRoute(config, OWN_KEY_ROUTE_FACTS);

      expect(
        route.kind,
        `${modelId} (${config.provider}) is servable but has no direct API-key owner`,
      ).not.toBe('no-api-key');
    }
  });
});

describe('model availability', () => {
  // Losing a session must neither advertise a working plan nor spend a stored API key.
  it.effect(
    'requires sign-in for a plan whose account in use lost its session, even with keys',
    () =>
      Effect.gen(function* () {
        const ended = JSON.stringify({ signedOut: true });
        const host = yield* installAccessPlatform({
          secrets: {
            ...OPENAI_KEY_SECRETS,
            [apiKeySecretName('xai')]: 'test-key',
            'auth.chatgpt.active': 'k1',
            'auth.chatgpt.account.k1': ended,
            'auth.xai-grok.active': 'k1',
            'auth.xai-grok.account.k1': ended,
          },
        });
        const options = yield* readHostModelOptions(host, [
          SETUP_MODEL_BY_PROVIDER.openai,
          SETUP_MODEL_BY_PROVIDER.xai,
        ]);
        expect(options.map(isModelOptionAvailable)).toStrictEqual([
          false,
          false,
        ]);
        for (const option of options) {
          expect(option.usageRoute).toBeUndefined();
          expect(option.unavailableReason).toMatch(/sign in/i);
        }
      }),
  );

  // Failure mode: ChatGPT discovery can block an unrelated helper model
  // or rotate credentials even though the helper uses its own key.
  it.effect('checks a direct route without contacting ChatGPT', () =>
    Effect.gen(function* () {
      const host = yield* installAccessPlatform({
        config: { 'chatgptCodex.preferSubscription': true },
        secrets: {
          [apiKeySecretName('anthropic')]: 'test-key',
          'auth.chatgpt.active': 'k1',
          'auth.chatgpt.account.k1': JSON.stringify({
            accessToken: 'access',
            refreshToken: 'refresh',
            expiresAtMs: 3600000,
          }),
        },
      });
      const [model] = yield* readHostModelOptions(host, [
        'anthropic/claude-sonnet-5-5',
      ]);
      expect(model.availability).toBe('provider-key');
    }),
  );

  it.effect('does not treat a Moonshot key as a Kimi Code credential', () =>
    Effect.gen(function* () {
      const host = yield* installAccessPlatform({
        secrets: { [apiKeySecretName('moonshot')]: 'sk-moonshot' },
      });

      const [model] = modelOptionsFrom(
        yield* readHostModelOptions(host, [KIMI_CODING]),
      );

      expect(model).toMatchObject({
        provider: 'kimiCode',
        availability: 'missing-key',
      });
    }),
  );
});
