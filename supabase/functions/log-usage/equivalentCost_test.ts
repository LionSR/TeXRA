import { equal } from 'node:assert/strict';

import { equivalentListCost } from './equivalentCost.ts';

/** One usage entry's tokens: input (cache misses), output, cached, reasoning. */
type Tokens = readonly [
  input: number,
  output: number,
  cached?: number,
  reasoning?: number,
];

const CASES: ReadonlyArray<
  readonly [name: string, model: string, tokens: Tokens, cost?: number]
> = [
  // $4/M input, $20/M output, cache discount 0.1 under the 272K long-context
  // tier. The fast tier ($8/$40) must not be used.
  ['standard-tier list price', 'gpt-5.6-sol', [100_000, 10_000], 0.6],
  ['cached input at its discount', 'gpt-5.6-sol', [0, 0, 100_000], 0.04],
  // OpenAI's output count already includes its reasoning tokens.
  [
    'reasoning tokens once',
    'gpt-5.6-sol',
    [0, 1_000_000, undefined, 400_000],
    20,
  ],
  ['a model reported by short name', 'gpt-5.5', [100_000, 0], 0.5],
  // A 300K prompt is above the 272K tier, so the whole request bills at
  // $4 / $15 with the 0.05 cache factor: 0.8 + 0.02 + 0.15.
  [
    'a long prompt at the long-context tier',
    'gpt-6.1-sol',
    [200_000, 10_000, 100_000],
    0.97,
  ],
  [
    'nothing for a model without a registry entry',
    'not-a-real-model',
    [1_000_000, 1_000_000],
  ],
];

for (const [name, model, tokens, expected] of CASES)
  Deno.test(`prices ${name}`, () => {
    const [inputTokens, outputTokens, cachedInputTokens, reasoningTokens] =
      tokens;
    equal(
      equivalentListCost({
        model,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        reasoningTokens,
      }),
      expected,
    );
  });
