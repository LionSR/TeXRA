// Third-party imports
import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { assert, expect } from 'vitest';

// Local imports
import {
  apiKeySecretName,
  decideModelRoute,
  MODEL_CONFIGS,
  type ModelConfig,
} from '@texra-ai/llm';
import { PLAN_SETTINGS } from '@texra-ai/worldline/schemas';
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
      [PLAN_SETTINGS['glm-coding-plan-subscription'].key]: true,
      [PLAN_SETTINGS['kimi-code-subscription'].key]: false,
    },
    secrets: { [apiKeySecretName('glm')]: 'glm-key' },
  }),
  { buildPerTest: true },
)('coding-plan subscription runtime', (it) => {
  it.effect.each([
    {
      name: 'Coding Plan',
      providerEndpoint: '',
      baseUrl: 'https://open.bigmodel.cn/api/v1',
      usageRoute: 'glm-coding-plan-subscription',
    },
    {
      name: 'provider custom endpoint',
      providerEndpoint: 'http://proxy.test/api/coding/paas/v4/',
      baseUrl: 'http://proxy.test/api/coding/paas/v4',
      usageRoute: undefined,
    },
  ])(
    'keeps the bound endpoint and subscription usage aligned for $name',
    ({ providerEndpoint, baseUrl, usageRoute }) =>
      Effect.gen(function* () {
        const { roots } = yield* FakeHost;
        yield* roots.globalState.update(
          'endpoint.glm.openai-responses',
          providerEndpoint,
        );

        assert(GLM53);
        const endpoint = yield* boundEndpoint(GLM53);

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

// Failure mode: a Kimi Code switch a person turned on, its key removed since,
// billed the per-token Moonshot key without a word.
layer(
  FakeHost.layer({
    secrets: { [apiKeySecretName('moonshot')]: 'moonshot-key' },
  }),
  { buildPerTest: true },
)('a Kimi Code switch without its key', (it) => {
  it.effect('keeps the plan once turned on, and not by its default', () =>
    Effect.gen(function* () {
      const { roots } = yield* FakeHost;
      const kimi = MODEL_CONFIGS['moonshot/kimi-k3.1-pro'];
      assert(kimi);
      expect(yield* boundEndpoint(kimi)).not.toHaveProperty('usageRoute');

      yield* roots.globalState.update(
        PLAN_SETTINGS['kimi-code-subscription'].key,
        true,
      );
      expect(yield* boundEndpoint(kimi)).toHaveProperty(
        'usageRoute',
        'kimi-code-subscription',
      );
    }),
  );
});
