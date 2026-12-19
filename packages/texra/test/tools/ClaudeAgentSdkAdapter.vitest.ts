// Claude Agent SDK boundary: the run's usage and cost are summed from the
// SDK's authoritative per-model usage, nested model calls included, and a
// resumed session's turn counts only what it spent itself.

// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import {
  claudeResultSpend,
  claudeTurnUsage,
} from '@texra/tools/agentCli/claudeAgent';

describe('Claude Agent SDK adapter', () => {
  it('folds authoritative modelUsage across main and nested model calls', () => {
    // cast: the SDK's ModelUsage type changes across versions; usage reads only these fields.
    const spend = claudeResultSpend({
      modelUsage: {
        main: {
          inputTokens: 100,
          outputTokens: 20,
          cacheReadInputTokens: 40,
          cacheCreationInputTokens: 5,
          webSearchRequests: 0,
          costUSD: 0.01,
          contextWindow: 200_000,
          maxOutputTokens: 32_000,
        },
        subagent: {
          inputTokens: 70,
          outputTokens: 30,
          cacheReadInputTokens: 10,
          cacheCreationInputTokens: 2,
          webSearchRequests: 1,
          costUSD: 0.02,
          contextWindow: 200_000,
          maxOutputTokens: 32_000,
        },
      },
    } as never);

    expect(spend && claudeTurnUsage(spend, undefined)).toEqual({
      inputTokens: 227,
      outputTokens: 50,
      cachedInputTokens: 50,
      cacheMissInputTokens: 177,
      cacheWriteTokens: 7,
      cost: 0.03,
    });
  });

  it("counts a resumed session's turn apart from the total its transcript saved", () => {
    // A resumed session's result carries the earlier turns' spend too.
    const before = {
      inputTokens: 100,
      outputTokens: 10,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      costUSD: 0.25,
    };
    const after = {
      inputTokens: 250,
      outputTokens: 30,
      cacheReadInputTokens: 40,
      cacheCreationInputTokens: 0,
      costUSD: 0.75,
    };

    expect(claudeTurnUsage(after, before)).toEqual({
      inputTokens: 190,
      outputTokens: 20,
      cachedInputTokens: 40,
      cacheMissInputTokens: 150,
      cost: 0.5,
    });
  });
});
