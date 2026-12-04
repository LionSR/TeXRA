// Third-party imports
import { Schema } from 'effect';
import {
  DEFAULT_MODEL_CAPABILITIES,
  type Model,
  type ModelConfig,
  type ModelOrigin,
  ModelProvider,
} from '@texra-ai/llm';

// Local imports
import { routePolicies } from '@agent/runtime/modelAccess/failureInfo';
import type { BoundModel } from '@texra-ai/worldline/plugins';
import { MODEL_RETRY_MAX_ATTEMPTS_SETTING } from '@texra-ai/worldline/schemas';

type TestModelConfig = Partial<Omit<ModelConfig, 'capabilities'>> & {
  capabilities?: Partial<ModelConfig['capabilities']>;
};

/** Build a complete model config while keeping each test's meaningful overrides visible. */
export function buildTestModelConfig(
  config: TestModelConfig = {},
  overrides: TestModelConfig = {},
): ModelConfig {
  const { capabilities, ...configFields } = config;
  const { capabilities: capabilityOverrides, ...overrideFields } = overrides;

  const fields = {
    label: 'Test Model',
    id: 'test-model',
    shortName: 'test-model',
    provider: ModelProvider.OPENAI,
    maxOutputTokens: 1024,
    inputPrice: 0,
    outputPrice: 0,
    contextWindow: 200_000,
    openRouterOnly: false,
    ...configFields,
    ...overrideFields,
  };
  return {
    // The registry derives a ref from provider and id; a test that sets
    // either gets the matching ref unless it names one.
    ref: `${fields.provider}/${fields.id}`,
    ...fields,
    capabilities: {
      ...DEFAULT_MODEL_CAPABILITIES,
      ...capabilities,
      ...capabilityOverrides,
    },
  };
}

/** The origin a test binding and a scripted turn name. */
export const TEST_ORIGIN = {
  protocol: 'openai-responses',
  codecVersion: 1,
  requestedModel: 'test-model',
  deployment: {
    endpoint: 'https://api.example.test/v1',
    credentialScope: 'deepseek',
  },
} as const satisfies ModelOrigin;

/** A scenario's binding: any field of it, and whether its model reads images. */
type TestBinding = Partial<BoundModel> & {
  readonly supportsVision?: boolean;
};

/** `model` bound the way `bindModel` binds an API-key route. */
export function testBinding(
  model: Model,
  { supportsVision = false, ...overrides }: TestBinding = {},
): BoundModel {
  const config = buildTestModelConfig({
    contextWindow: 200_000,
    capabilities: { supportsVision },
  });
  return {
    modelId: 'test-model',
    catalogEntry: config,
    config,
    backend: 'deepseek',
    declinedRoutes: [],
    model,
    origin: TEST_ORIGIN,
    route: {
      kind: 'api-key',
      endpoint: 'https://api.deepseek.com',
      provider: 'deepseek',
      plan: null,
    },
    forcedToolChoice: true,
    billing: 'api-key',
    maxOutputTokens: null,
    serviceTier: null,
    routes: routePolicies(['test-route'], 'test-model'),
    automaticRetries: Schema.decodeUnknownSync(
      MODEL_RETRY_MAX_ATTEMPTS_SETTING.schema,
    )(undefined),
    textOnly: false,
    ...overrides,
  };
}
