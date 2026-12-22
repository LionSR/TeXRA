// Third-party imports
import { APIError, BadRequestError as OpenAIBadRequestError } from 'openai';
import { describe, expect, it } from 'vitest';

// Local imports
import { openaiFailure } from '../../src/api/openaiResponsesCodec.js';
import { judgeFailure } from '../../src/api/verdict.js';
import { ModelError, type BillingRoute } from '../../src/errors.js';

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

/** What a vendor documents that it answers, and the verdict it means. */
interface DocumentedReply {
  readonly reply: string;
  readonly status: number;
  readonly error: string | Readonly<Record<string, unknown>>;
  readonly route?: BillingRoute;
  readonly verdict: Readonly<Record<string, unknown>>;
}

const KIMI = 'kimi-code-subscription';
const GLM = 'glm-coding-plan-subscription';
const OUT_OF_CREDIT = { retryable: false, quota: { plan: null } };
const TOO_LONG = { kind: 'context-overflow', retryable: false };

const DOCUMENTED: readonly DocumentedReply[] = [
  {
    reply: "Kimi Code's 5-hour limit",
    status: 429,
    error: {
      message:
        "You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends.",
    },
    route: KIMI,
    verdict: { retryable: false, quota: { plan: KIMI } },
  },
  {
    reply: "Kimi Code's weekly limit",
    status: 429,
    error: { message: "You've reached your weekly (7-day) usage limit." },
    route: KIMI,
    verdict: { retryable: false, quota: { plan: KIMI } },
  },
  {
    reply: "Kimi Code's concurrency limit, which passes",
    status: 429,
    error: { message: "You've reached your concurrent request limit." },
    route: KIMI,
    verdict: { retryable: true, quota: undefined },
  },
  {
    reply: "GLM's 5-hour limit, reset in China time",
    status: 429,
    error: {
      code: '1308',
      message:
        'Usage limit reached for 5 hour. Your limit will reset at 2026-12-22 22:58:30',
    },
    route: GLM,
    verdict: {
      retryable: false,
      quota: { plan: GLM, resetAt: Date.UTC(2026, 11, 22, 14, 58, 30) },
    },
  },
  {
    reply: "GLM's expired plan",
    status: 429,
    error: { code: '1309', message: 'Your package has expired.' },
    route: GLM,
    verdict: { kind: 'invalid-request', retryable: false, quota: undefined },
  },
  {
    reply: "GLM's empty balance",
    status: 429,
    error: { code: '1113', message: 'Insufficient balance. Please recharge.' },
    verdict: OUT_OF_CREDIT,
  },
  {
    reply: "Moonshot's empty balance",
    status: 429,
    error: {
      type: 'exceeded_current_quota_error',
      message: 'Account balance is insufficient',
    },
    verdict: OUT_OF_CREDIT,
  },
  {
    reply: "OpenAI's empty balance",
    status: 429,
    error: { code: 'credit_balance_exhausted', message: 'No credit.' },
    verdict: OUT_OF_CREDIT,
  },
  {
    reply: "a spending limit set on Anthropic's console",
    status: 400,
    error: {
      type: 'invalid_request_error',
      message: 'You have reached your specified API usage limits.',
    },
    verdict: OUT_OF_CREDIT,
  },
  {
    reply: "Anthropic's overflow",
    status: 400,
    error: {
      type: 'invalid_request_error',
      message: 'prompt is too long: 208310 tokens > 200000 maximum',
    },
    verdict: TOO_LONG,
  },
  {
    reply: "Kimi Code's overflow",
    status: 400,
    error: { message: 'Your request exceeded model token limit: 262144' },
    verdict: TOO_LONG,
  },
  {
    reply: "xAI's error, which is its sentence",
    status: 429,
    error: 'The model is at capacity.',
    verdict: { retryable: true, message: 'The model is at capacity.' },
  },
];

it.each(DOCUMENTED)('reads $reply', ({ status, error, route, verdict }) => {
  const raised = APIError.generate(status, { error }, undefined, new Headers());
  const { kind, message, quota, retryable } = judgeFailure(
    openaiFailure(raised),
    route ?? 'api-key',
    false,
  );

  expect({ kind, message, quota, retryable }).toMatchObject(verdict);
});
