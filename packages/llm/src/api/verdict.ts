/**
 * The verdict on a failure a binding raised, read off the vendor's reply:
 * the status it resolves to, whether repeating it can succeed, which route
 * it is evidence about, and whether it overflowed the window, used up a
 * quota or lost a stored continuation. The caller reads these fields and
 * never the SDK error behind them.
 *
 * The reply is the SDK error the adapter kept as `cause`; a failure with no
 * SDK error (a terminal event's own error object) is judged on its message
 * and status alone.
 */
import { Effect, Stream, Struct } from 'effect';

import {
  isRetryableStatus,
  ModelError,
  type BillingRoute,
  type PlanRoute,
} from '../errors.js';
import { readReply, type Reply } from './failureReply.js';
import type { Model, ResolvedTurn } from '../turn.js';

type Quota = NonNullable<ModelError['quota']>;

/**
 * What vendors answer for one verdict: their codes, each its own vendor's,
 * and the wording of a vendor that sends no code of its own for it.
 */
interface Evidence {
  readonly codes?: ReadonlySet<string>;
  readonly wording?: RegExp;
}

const shows = (reply: Reply, { codes, wording }: Evidence): boolean =>
  reply.codes.some((code) => codes?.has(code)) ||
  wording?.test(reply.text) === true;

/** The input does not fit the model's context window. */
const OVERFLOW: Evidence = {
  codes: new Set([
    'context_length_exceeded', // OpenAI
    '1261', // GLM
  ]),
  wording: new RegExp(
    [
      'prompt is too long', // Anthropic
      'exceeds context window', // Anthropic
      'token limit exceeded', // Anthropic
      'exceeds the context window', // OpenAI Responses API
      'maximum context length', // OpenAI
      'too many tokens', // OpenAI
      'context length exceeded', // Google
      'input too long', // Google
      'input token length too long', // Moonshot
      'exceeded model token limit', // Kimi Code
      'total message size \\d+ exceeds limit', // Kimi Code
    ].join('|'),
    'i',
  ),
};

/** The same of a request this package refused to send, in its own words. */
const OWN_OVERFLOW: Evidence = {
  wording: /context.?(window|length)|maximum context/i,
};

/**
 * The account's billing stops the request: it is out of credit, or past a
 * spending limit. A 402 says so at every vendor; these come under another
 * status, several as the 429 of a passing rate limit.
 */
const BILLING_STOPPED: Evidence = {
  codes: new Set([
    // Anthropic. A ramp limit (`ramp_limit_exceeded`) does pass, and is not
    // here.
    'enforced_spend_limit_reached',
    'contract_spend_limit_reached',
    'linked_organization_spend_limit_reached',
    'linked_organization_billing_unavailable',
    'user_profile_billing_not_authorized',
    // OpenAI
    'insufficient_quota',
    'credit_balance_exhausted',
    'billing_not_active',
    'api_key_spend_limit_exceeded',
    'project_spend_limit_exceeded',
    'organization_spend_limit_exceeded',
    'organization_usage_limit_exceeded',
    'exceeded_current_quota_error', // Moonshot
    '1113', // GLM
  ]),
  wording: new RegExp(
    [
      'credit balance is too low', // Anthropic
      'reached your specified (workspace )?API usage limits', // Anthropic
      'exceeded your current quota', // OpenAI
      'credit balance is insufficient', // Kimi Code
      'extra usage balance has run out', // Kimi Code
      'reached the extra usage limit', // Kimi Code
    ].join('|'),
    'i',
  ),
};

/** A 429 that is no rate limit: the route will not carry the request, however
 *  soon it is sent again. */
const NOT_CARRIED: Evidence = {
  codes: new Set([
    'quota_exceeded', // Google: the day's quota
    '1309', // GLM: the plan expired
    '1311', // GLM: the plan does not include the model
    '1313', // GLM: limited under the fair usage policy
    '1314', // GLM: the enterprise plan expired
    '1315', // GLM: a key of another product
  ]),
};

/** The reset a GLM message states, in China time (UTC+8, no daylight saving). */
function chinaTimeIn(text: string): number | undefined {
  const match = /(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(text);
  if (!match) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour - 8, minute, second);
}

/** How a plan says its quota ran out. */
interface PlanLimit extends Evidence {
  /** The reset the reply's text states, where the body counts none. */
  readonly statedReset?: (text: string) => number | undefined;
}

/**
 * Each plan's limit. A plan with codes of its own is known by them. SuperGrok
 * and Kimi Code share their API-key hosts and send none, so their wording is
 * read only on the plan's own route. A passing rate limit ("too many
 * requests") matches neither.
 */
const PLAN_LIMITS: Readonly<Record<PlanRoute, PlanLimit>> = Object.freeze({
  // Its `subscription_sharing_usage_unavailable` is a temporary 503.
  'chatgpt-subscription': {
    codes: new Set(['subscription_sharing_usage_limit_exceeded']),
  },
  'xai-subscription': {
    wording:
      /usage limit|quota.{0,24}(exceeded|exhausted|reached)|exceeded your (usage|quota)|weekly (usage )?limit|monthly (usage )?limit/i,
  },
  // Its 5-hour, weekly and monthly limits.
  'kimi-code-subscription': {
    wording: /reached your .{0,24}usage limit|quota will be refreshed/i,
  },
  // Its 5-hour, weekly and monthly limits, with extra usage spent or capped.
  'glm-coding-plan-subscription': {
    codes: new Set([
      '1308',
      '1310',
      '1316',
      '1317',
      '1318',
      '1319',
      '1320',
      '1321',
    ]),
    statedReset: chinaTimeIn,
  },
});

/** The quota a reply says ran out: a plan's first, then the account's credit. */
function exhaustedQuota(reply: Reply, route: BillingRoute): Quota | undefined {
  const plan = Struct.keys(PLAN_LIMITS).find((candidate) => {
    const { codes, wording } = PLAN_LIMITS[candidate];
    return shows(reply, candidate === route ? { codes, wording } : { codes });
  });
  const { resetsInSeconds, status, text } = reply;
  if (plan === undefined)
    return status === 402 || shows(reply, BILLING_STOPPED)
      ? { plan: null }
      : undefined;
  const resetAt =
    resetsInSeconds === undefined
      ? PLAN_LIMITS[plan].statedReset?.(text)
      : Date.now() + Math.round(resetsInSeconds * 1000);
  return resetAt === undefined ? { plan } : { plan, resetAt };
}

/** A chained request's stored response is missing or past retention. */
const continuationGone = ({ status, message }: Reply): boolean =>
  status === 404 ||
  ((status === 400 || status === undefined) &&
    /previous[_ ]?(response|interaction)/i.test(message) &&
    /not found|expired|no longer|does not exist/i.test(message));

/**
 * `error` with the verdict its reply supports, for a binding that bills
 * through `route`, on a request that `chained` on a stored response or not.
 *
 * Only a request that chained on a stored response can have lost it: a 404
 * on one that chained nothing (a missing model) keeps its kind. A rate limit
 * is its status (429) and a used-up quota its `quota`: neither changes the
 * kind. A 429 that is no rate limit does.
 */
export function judgeFailure(
  error: ModelError,
  route: BillingRoute,
  chained: boolean,
): ModelError {
  const reply = readReply(error);
  const { status } = reply;
  // A reply with no status could not be read, which is worth repeating.
  const passing = status === undefined || isRetryableStatus(status);
  const overflows =
    shows(reply, OVERFLOW) ||
    (error.kind === 'invalid-request' && shows(reply, OWN_OVERFLOW));
  // Under a retryable status an overflow keeps its kind (a rate limit that
  // mentions tokens), but is not one to repeat blindly.
  const terminalOverflow =
    overflows && (status === undefined || !isRetryableStatus(status));
  const quota = terminalOverflow ? undefined : exhaustedQuota(reply, route);
  let { kind } = error;
  if (terminalOverflow) kind = 'context-overflow';
  else if (chained && continuationGone(reply)) kind = 'continuation-gone';
  else if (shows(reply, NOT_CARRIED)) kind = 'invalid-request';
  const repeatable =
    error.retryable && passing && !overflows && quota === undefined;
  return new ModelError({
    ...error,
    kind,
    message:
      reply.message ||
      (terminalOverflow
        ? 'Conversation exceeds the model context window.'
        : ''),
    cause: error.cause,
    // The reply can rule a retry out, never override the producer's decision
    // not to repeat an operation (such as cancellation of already-finished
    // work). What it leaves open is the judged kind's default.
    retryable: repeatable ? undefined : false,
    ...(status === undefined ? {} : { status }),
    ...(quota === undefined ? {} : { quota }),
  });
}

/** `model` with every failure judged against the vendor's reply. */
export function judgedModel(model: Model, billing: BillingRoute): Model {
  const judge = (error: ModelError) => judgeFailure(error, billing, false);
  // A turn chains when it sends a stored response's anchor; an observation
  // polls its operation and chains nothing.
  const judgeTurn = (turn: ResolvedTurn) => (error: ModelError) =>
    judgeFailure(
      error,
      billing,
      'continuation' in turn && turn.continuation !== undefined,
    );
  const { uploadFile, background } = model;
  return {
    prepareTurn: (request) =>
      Effect.mapError(model.prepareTurn(request), judge),
    streamTurn: (turn) =>
      Stream.mapError(model.streamTurn(turn), judgeTurn(turn)),
    ...(uploadFile && {
      uploadFile: (file) => Effect.mapError(uploadFile(file), judge),
    }),
    ...(background && {
      background: {
        submit: (turn) =>
          Effect.mapError(background.submit(turn), judgeTurn(turn)),
        observe: (turn, operation, deadlineAtMs) =>
          Stream.mapError(
            background.observe(turn, operation, deadlineAtMs),
            judge,
          ),
        cancel: (operation) =>
          Effect.mapError(background.cancel(operation), judge),
      },
    }),
  };
}
