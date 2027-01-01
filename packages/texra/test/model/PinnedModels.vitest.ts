// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import {
  decideModelRoute,
  MODEL_CONFIGS,
  modelConfig,
  OWN_KEY_ROUTE_FACTS,
} from '@texra-ai/llm';
import { Settings } from '@texra-ai/worldline/plugins';
import { HELPER_MODEL_SETTING } from '@texra-ai/worldline/schemas';
import {
  CLI_CHEAP_START_MODEL,
  CURATED_MODELS,
} from '@texra/model/curatedModels';
import { CLAUDE_AGENT_DEFAULT_MODEL } from '@texra/tools/agentCli/claudeAgent';
import { CODEX_DEFAULT_MODEL } from '@texra/tools/agentCli/codexConfig';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { modelReleaseDate } from '@texra/model/modelReleaseDate';
import { SETUP_MODEL_BY_PROVIDER } from '@texra/model/setupModelDefaults';

/**
 * Every model id TeXRA ships as literal data. An llm-zoo bump that retires or
 * deprecates one fails here, and the pin is replaced by hand: nothing probes
 * a dead model or swaps one silently at runtime.
 */
const PINNED: readonly (readonly [string, string])[] = [
  [
    'helper model setting',
    Settings.defaultOf(TEXRA_SETTINGS.catalog, HELPER_MODEL_SETTING) ?? '',
  ],
  ['terminal start model', CLI_CHEAP_START_MODEL],
  ...CURATED_MODELS.map((model) => ['CURATED_MODELS', model] as const),
  ...Object.entries(SETUP_MODEL_BY_PROVIDER).map(
    ([provider, model]) => [`setup model for ${provider}`, model] as const,
  ),
  ['Claude Code model', CLAUDE_AGENT_DEFAULT_MODEL],
  ['Codex model', CODEX_DEFAULT_MODEL],
];

describe('pinned model ids', () => {
  it.each(PINNED)('%s: %s is in the catalog', (_, model) => {
    expect(modelConfig(model), `unknown model "${model}"`).toBeDefined();
  });

  // An llm-zoo bump adds models; one without a date sorts below every older
  // model of its provider.
  it('every model of the catalog has a release date', () => {
    expect(
      Object.values(MODEL_CONFIGS)
        .filter((config) => modelReleaseDate(config) === '')
        .map(({ ref }) => ref),
    ).toEqual([]);
  });

  // Setup calls a provider ready by its setup model, and the launcher picks
  // among the enabled ones.
  it('every setup model starts enabled', () => {
    expect(CURATED_MODELS).toEqual(
      expect.arrayContaining(Object.values(SETUP_MODEL_BY_PROVIDER)),
    );
  });

  // The pinned OpenAI model is checked before looking up another model from
  // the signed-in account.
  it('the ChatGPT setup model routes to the subscription', () => {
    const config = modelConfig(SETUP_MODEL_BY_PROVIDER.openai);
    expect(config).toBeDefined();
    if (config === undefined) return;
    expect(
      decideModelRoute(config, {
        ...OWN_KEY_ROUTE_FACTS,
        plans: ['chatgpt-subscription'],
      }),
    ).toMatchObject({ kind: 'session', plan: 'chatgpt-subscription' });
  });
});
