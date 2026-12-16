// Third-party imports
import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { afterEach, expect } from 'vitest';

// Local imports
import {
  apiKeySecretName,
  decideModelRoute,
  MODEL_CONFIGS,
  type ModelConfig,
} from '@texra-ai/llm';
import {
  GLM_CODING_PLAN_SETTING,
  KIMI_CODE_PREFER_SETTING,
} from '@texra-ai/worldline/schemas';
import { modelOptionsFor } from '@texra-ai/worldline/host';
import { Secrets } from '@texra-ai/worldline/plugins';
import { readModelSettings } from '@model/modelSettings';
import { FakeHost } from '@test/support/testKernel';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';

const GLM53 = MODEL_CONFIGS['glm/glm-5.3'];

/** `effect` reading the test host's secrets as its `Secrets`, with the
 *  subscription accounts over them. */
const withHostSecrets = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  FakeHost.use((host) =>
    effect.pipe(Effect.provide(Secrets.layer(host.secrets, host.app.client))),
  );

/** The endpoint and plan the decided route binds `config` to. */
const boundEndpoint = (config: ModelConfig) =>
  Effect.gen(function* () {
    const { roots } = yield* FakeHost;
    const { route: facts } =
      yield* readModelSettings(roots).pipe(withHostSecrets);
    const route = decideModelRoute(config, facts);
    if (route.kind !== 'api-key') {
      throw new Error(`unexpected ${route.kind} route`);
    }
    const baseUrl = route.endpoint;
    return route.plan !== null
      ? { baseUrl, usageRoute: route.plan }
      : { baseUrl };
  });

// Each test's host is its own, so the state a case writes reaches no other.
layer(
  FakeHost.layer({
    globalState: {
      [GLM_CODING_PLAN_SETTING.key]: true,
      [KIMI_CODE_PREFER_SETTING.key]: false,
    },
    secrets: { [apiKeySecretName('glm')]: 'glm-key' },
  }),
  { buildPerTest: true },
)('coding-plan subscription runtime', (it) => {
  afterEach(() => {
    delete MODEL_CONFIGS['glm/glm-5.3'].baseUrl;
  });

  it.effect.each([
    {
      name: 'Coding Plan',
      providerEndpoint: '',
      modelBaseUrl: undefined,
      baseUrl: 'https://open.bigmodel.cn/api/v1',
      usageRoute: 'glm-coding-plan-subscription',
    },
    {
      name: 'provider custom endpoint',
      providerEndpoint: 'http://proxy.test/api/coding/paas/v4/',
      modelBaseUrl: undefined,
      baseUrl: 'http://proxy.test/api/coding/paas/v4',
      usageRoute: undefined,
    },
    {
      name: 'model custom endpoint',
      providerEndpoint: 'provider.test/v4',
      modelBaseUrl: 'https://model.test/v4',
      baseUrl: 'https://model.test/v4',
      usageRoute: undefined,
    },
  ])(
    'keeps the bound endpoint and subscription usage aligned for $name',
    ({ providerEndpoint, modelBaseUrl, baseUrl, usageRoute }) =>
      Effect.gen(function* () {
        const { roots } = yield* FakeHost;
        yield* roots.globalState.update(
          'endpoint.glm.openai-responses',
          providerEndpoint,
        );
        if (modelBaseUrl) MODEL_CONFIGS['glm/glm-5.3'].baseUrl = modelBaseUrl;

        const endpoint = yield* boundEndpoint({
          ...GLM53,
          baseUrl: modelBaseUrl,
        });

        expect(endpoint).toEqual({
          baseUrl,
          ...(usageRoute && { usageRoute }),
        });
        expect(
          (yield* modelOptionsFor(roots).pipe(
            Effect.flatMap((read) => read.named(['glm/glm-5.3'])),
            withHostSecrets,
            Effect.provide(noHttpClientLayer),
          ))[0]?.usageRoute,
        ).toBe(usageRoute);
      }),
  );
});
