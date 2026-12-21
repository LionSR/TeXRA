// Third-party imports
import { APIError, BadRequestError as OpenAIBadRequestError } from 'openai';
import { describe, expect, it } from 'vitest';

// Local imports
import { openaiFailure } from '../../src/api/openaiResponsesCodec.js';
import { judgeFailure } from '../../src/api/verdict.js';
import { ModelError } from '../../src/errors.js';

/** An OpenAI SDK failure as the binding raises and judges it. */
const judged = (cause: unknown) =>
  judgeFailure(openaiFailure(cause), 'api-key', false);

describe('context-window overflow', () => {
  it("is the verdict on OpenAI's native error code even when the message wording is unfamiliar", () => {
    const err = new OpenAIBadRequestError(
      400,
      { code: 'context_length_exceeded', message: 'Some brand-new wording' },
      'Some brand-new wording',
      new Headers(),
    );

    expect(judged(err)).toMatchObject({ kind: 'context-overflow' });
  });
});

describe('an account out of credit', () => {
  // DeepSeek answers a request on an empty balance with a 402 whose error
  // type, not its code, says why (the code is a generic
  // `invalid_request_error`).
  it("is the credit verdict on DeepSeek's insufficient balance", () => {
    const err = new APIError(
      402,
      {
        message: 'Insufficient Balance',
        type: 'insufficient_balance_error',
        param: null,
        code: 'invalid_request_error',
      },
      '402 Insufficient Balance',
      new Headers(),
    );

    expect(judged(err)).toMatchObject({ quota: { plan: null } });
  });

  // Anthropic answers a request past the tier's monthly spend cap with a 429
  // typed as a rate limit; only its error code says waiting will not help.
  it("is the credit verdict on Anthropic's spend-cap 429, not a rate limit", () => {
    const capped = new ModelError({
      kind: 'provider-rejection',
      status: 429,
      message: 'You have reached your API usage limits.',
      cause: {
        type: 'error',
        error: {
          type: 'rate_limit_error',
          message: 'You have reached your API usage limits.',
          details: { error_code: 'enforced_spend_limit_reached' },
        },
      },
    });

    expect(judgeFailure(capped, 'api-key', false)).toMatchObject({
      retryable: false,
      quota: { plan: null },
    });
  });
});

describe('a ChatGPT plan limit', () => {
  // OpenAI can end a streamed response with `response.failed` once the plan
  // runs out; the stream's terminal event carries the error as a plain object.
  it('is the quota verdict when it arrives as a failed response event', () => {
    const failed = new ModelError({
      kind: 'provider-rejection',
      message: 'Usage limit reached.',
      cause: {
        code: 'subscription_sharing_usage_limit_exceeded',
        message: 'Usage limit reached.',
      },
    });

    expect(
      judgeFailure(failed, 'chatgpt-subscription', false).quota,
    ).toStrictEqual({ plan: 'chatgpt-subscription' });
  });
});
