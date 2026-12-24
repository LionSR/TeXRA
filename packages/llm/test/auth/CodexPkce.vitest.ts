import { it } from '@effect/vitest';
import { describe, expect } from 'vitest';

import {
  chooseReasoning,
  selectModel,
  decideModelRoute,
  DEFAULT_MODEL_CAPABILITIES,
  type ModelConfig,
  ModelProvider,
  OWN_KEY_ROUTE_FACTS,
  ReasoningEffort,
  type RouteFacts,
} from '@texra-ai/llm';

/** A minimal OpenAI `ModelConfig` fixture, overridable per test. */
function openAIModel(overrides: Partial<ModelConfig> = {}): ModelConfig {
  return {
    ref: 'openai/gpt-test',
    label: 'Test Model',
    id: 'gpt-test',
    shortName: 'gpt-test',
    provider: ModelProvider.OPENAI,
    maxOutputTokens: 128_000,
    inputPrice: 1,
    outputPrice: 1,
    contextWindow: 400_000,
    capabilities: { ...DEFAULT_MODEL_CAPABILITIES },
    openRouterOnly: false,
    ...overrides,
  };
}

describe('codex model eligibility', () => {
  // A persistent selection must not silently bill an API key, send a
  // hosted clock on a subscription, or inherit a saved effort level.
  it('keeps Astra on the selected ChatGPT plan with TeXRA managing persistence', () => {
    const astra = selectModel('openai/gpt-6.3-astra+persistent');
    if (!astra) throw new Error('Missing Astra');
    const route = decideModelRoute(astra.config, {
      ...OWN_KEY_ROUTE_FACTS,
      plans: ['chatgpt-subscription'],
      mode: astra.request.mode,
    });
    expect(route).toMatchObject({
      kind: 'session',
      plan: 'chatgpt-subscription',
    });
    expect(
      chooseReasoning(astra.config, astra.request, {
        route,
        userEffort: ReasoningEffort.HIGH,
      }),
    ).toMatchObject({ success: { thinking: true, mode: null, effort: null } });
  });

  it('sends a pro-mode request to the API key: the Codex backend serves no pro mode', () => {
    const model = openAIModel({
      codexSubscription: { contextWindow: 272_000 },
      modes: ['pro'],
    });
    const facts: RouteFacts = {
      ...OWN_KEY_ROUTE_FACTS,
      plans: ['chatgpt-subscription'],
    };
    expect(decideModelRoute(model, facts)).toMatchObject({
      kind: 'session',
      plan: 'chatgpt-subscription',
    });
    expect(decideModelRoute(model, { ...facts, mode: 'pro' }).kind).toBe(
      'api-key',
    );
  });
});
