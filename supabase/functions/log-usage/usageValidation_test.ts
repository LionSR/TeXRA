import { deepStrictEqual, equal } from 'node:assert/strict';

import { Result, Schema } from 'effect';

import {
  subscriptionSourceForUsage,
  UsageBatchSchema,
  UsageLogEntrySchema,
} from './usageValidation.ts';

const parseEntry = Schema.decodeUnknownSync(UsageLogEntrySchema);
const isEntry = (input: unknown) =>
  Result.isSuccess(Schema.decodeUnknownResult(UsageLogEntrySchema)(input));
const isBatch = (input: unknown) =>
  Result.isSuccess(Schema.decodeUnknownResult(UsageBatchSchema)(input));

const VALID_BATCH_ID = 'a584b784-a4f1-4d44-a99f-36767d31e79d';

function usageEntry() {
  return {
    timestamp: '2026-07-12T12:00:00.000Z',
    model: 'gpt-5',
    provider: 'openai-responses',
    inputTokens: 10,
    outputTokens: 5,
    cost: 0.01,
  };
}

Deno.test('derives the legacy subscription route from an explicit boolean', () => {
  const parsed = parseEntry({
    ...usageEntry(),
    viaChatGptSubscription: true,
  });

  equal(parsed.usageRoute, 'chatgpt-subscription');
});

Deno.test('classifies usage by the subscription that paid for it', () => {
  const sources = {
    'api-key': undefined,
    'kimi-code-subscription': 'kimi',
    'glm-coding-plan-subscription': 'glm',
    'xai-subscription': 'grok',
  };
  for (const [usageRoute, source] of Object.entries(sources))
    equal(
      subscriptionSourceForUsage(parseEntry({ ...usageEntry(), usageRoute })),
      source,
      usageRoute,
    );
});

Deno.test('rejects invalid present optional fields', () => {
  const invalidEntries = [
    { ...usageEntry(), usedRelay: 'yes' },
    { ...usageEntry(), responseTimeMs: -1 },
    { ...usageEntry(), viaChatGptSubscription: 'true' },
  ];

  deepStrictEqual(
    invalidEntries.map(isEntry),
    invalidEntries.map(() => false),
  );
});

Deno.test('accepts a mixed batch with a legacy relay entry', () => {
  const parsed = isBatch({
    batchId: VALID_BATCH_ID,
    entries: [
      usageEntry(),
      { ...usageEntry(), usageRoute: 'relay', usedRelay: true },
    ],
  });

  equal(parsed, true);
});

Deno.test('rejects a whole batch when any entry is invalid', () => {
  const parsed = isBatch({
    batchId: VALID_BATCH_ID,
    entries: [usageEntry(), { ...usageEntry(), inputTokens: -1 }],
  });

  equal(parsed, false);
});
