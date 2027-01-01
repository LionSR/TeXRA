import { describe, expect, it } from 'vitest';

import {
  decideModelRoute,
  DEFAULT_MODEL_CAPABILITIES,
  type ModelConfig,
  OWN_KEY_ROUTE_FACTS,
  ModelProvider,
  ReasoningEffort,
  routeConfig,
} from '@texra-ai/llm';

describe('provider capabilities', () => {
  it('prices every plan route at zero, the GLM coding plan included', () => {
    const glm: ModelConfig = {
      ref: 'glm/glm-5',
      label: 'GLM-5',
      id: 'glm-5',
      shortName: 'glm-5',
      provider: ModelProvider.GLM,
      maxOutputTokens: 128_000,
      inputPrice: 1,
      outputPrice: 3,
      contextWindow: 1_050_000,
      capabilities: DEFAULT_MODEL_CAPABILITIES,
      reasoning: { efforts: [ReasoningEffort.XHIGH] },
      openRouterOnly: false,
    };
    const route = decideModelRoute(glm, {
      ...OWN_KEY_ROUTE_FACTS,
      plans: ['glm-coding-plan-subscription'],
    });
    expect(route).toMatchObject({ plan: 'glm-coding-plan-subscription' });
    expect(routeConfig(glm, route)).toMatchObject({
      inputPrice: 0,
      outputPrice: 0,
    });
  });

  // Compaction and the overflow check read this window. Anything above what
  // the plan accepts as input lets a run grow until every request is refused.
  it('gives a ChatGPT plan its input limit as the context window', () => {
    const codex: ModelConfig = {
      ref: 'openai/gpt-test',
      label: 'Test Model',
      id: 'gpt-test',
      shortName: 'gpt-test',
      provider: ModelProvider.OPENAI,
      maxOutputTokens: 128_000,
      inputPrice: 1,
      outputPrice: 1,
      contextWindow: 400_000,
      codexSubscription: { contextWindow: 272_000 },
      capabilities: DEFAULT_MODEL_CAPABILITIES,
      openRouterOnly: false,
    };
    const route = decideModelRoute(codex, {
      ...OWN_KEY_ROUTE_FACTS,
      plans: ['chatgpt-subscription'],
    });
    expect(routeConfig(codex, route).contextWindow).toBe(272_000);
  });
});
