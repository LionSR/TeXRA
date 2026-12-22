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
import {
  Array as Arr,
  Effect,
  Option,
  Predicate,
  Stream,
  Struct,
} from 'effect';

import {
  isRetryableStatus,
  ModelError,
  type BillingRoute,
  type PlanRoute,
} from '../errors.js';
import {
  envelopes,
  firstNumber,
  firstString,
  numberField,
  readReply,
  stringField,
  type Reply,
} from './failureReply.js';
import type { Model, ResolvedTurn } from '../turn.js';

type Quota = NonNullable<ModelError['quota']>;

/** OpenAI's own code for an overflowed window: a versioned contract field, not prose. */
const CONTEXT_LENGTH_CODE = 'context_length_exceeded';

/** The wording of vendors whose SDKs give an overflow no finer code than a 400. */
const CONTEXT_WINDOW_PHRASES = [
  'exceeds context window', // Anthropic
  'exceeds the context window', // OpenAI Responses API
  'context length exceeded', // Google
  'maximum context length', // OpenAI
  'token limit exceeded', // Anthropic
  'too many tokens', // OpenAI
  'input too long', // Google
] as const;

const phrasesOverflow = (message: string): boolean =>
  CONTEXT_WINDOW_PHRASES.some((phrase) =>
    message.toLowerCase().includes(phrase),
  );

/** Whether the reply, or the package's own rejection, says the input overflowed the window. */
function overflowsWindow(error: ModelError, reply: Reply): boolean {
  const { source, body } = reply;
  if (
    (Predicate.isObject(source) && source.code === CONTEXT_LENGTH_CODE) ||
    (Predicate.isObject(body) && body.code === CONTEXT_LENGTH_CODE)
  )
    return true;
  if (source instanceof Error && phrasesOverflow(source.message)) return true;
  return (
    error.kind === 'invalid-request' &&
    (phrasesOverflow(error.message) ||
      /context.?(window|length)|too many tokens|maximum context/i.test(
        error.message,
      ))
  );
}

/** The reset a GLM message states, in China time (UTC+8, no daylight saving). */
function chinaTimeIn(message: string): number | undefined {
  const match = /(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(
    message,
  );
  if (!match) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour - 8, minute, second);
}

/** GLM Coding Plan quota codes (all 429); pay-as-you-go GLM never sends them. */
const GLM_PLAN_EXHAUSTED: ReadonlySet<string> = new Set([
  '1308', // usage limit for a window
  '1309', // plan expired
  '1310', // weekly or monthly limit
  '1316', // past 5 hours
  '1317', // past 7 days
  '1318', // past 5 hours, monthly spend limit
  '1319', // past 7 days, monthly spend limit
  '1320', // past 5 hours, monthly spend limit
  '1321', // past 7 days, monthly spend limit
]);

/** GLM Coding Plan transient limits (1302 rate, 1305 overload): retry after a pause. */
const GLM_PLAN_BUSY: ReadonlySet<string> = new Set(['1302', '1305']);

/**
 * SuperGrok and Kimi Code share their API-key hosts, so their limits are
 * read by phrase and only on their own route. A transient rate limit
 * ("too many requests") matches neither.
 */
const XAI_PLAN_LIMIT =
  /usage limit|quota.{0,24}(exceeded|exhausted|reached)|exceeded your (usage|quota)|weekly (usage )?limit|monthly (usage )?limit/i;
const KIMI_CODE_PLAN_LIMIT =
  /usage limit for this billing cycle|quota will be refreshed in the next cycle/i;

/** `plan` used up, until `resetAt` where the reply says. */
const usedUp = (plan: PlanRoute, resetAt: number | undefined): Quota =>
  resetAt === undefined ? { plan } : { plan, resetAt };

/** The time `seconds` from now, as a reply counts to its reset. */
const secondsFromNow = (seconds: number | undefined): number | undefined =>
  seconds === undefined ? undefined : Date.now() + Math.round(seconds * 1000);

/**
 * The ChatGPT plan's own limit reply, unique to its token-sharing route. Its
 * `subscription_sharing_usage_unavailable` is a temporary 503, not a limit.
 */
function chatgptPlanLimit(body: unknown): Quota | undefined {
  const candidate = envelopes(body).find(
    (fields) =>
      stringField(fields, 'code') ===
      'subscription_sharing_usage_limit_exceeded',
  );
  if (candidate === undefined) return undefined;
  return usedUp(
    'chatgpt-subscription',
    secondsFromNow(numberField(candidate, 'resets_in_seconds')),
  );
}

/** A shared-host plan's limit phrase, read only on that plan's own route. */
function sharedHostPlanLimit(
  plan: 'xai-subscription' | 'kimi-code-subscription',
  phrase: RegExp,
): PlanLimit {
  return (reply, onRoute) => {
    const message =
      firstString(reply.body, 'message') ??
      (Predicate.isObject(reply.source)
        ? stringField(reply.source, 'message')
        : undefined);
    if (!onRoute || message === undefined || !phrase.test(message))
      return undefined;
    return usedUp(
      plan,
      secondsFromNow(firstNumber(reply.body, 'resets_in_seconds')),
    );
  };
}

/** The GLM Coding Plan's quota codes, with the reset its body states. */
function glmPlanLimit(body: unknown): Quota | undefined {
  const candidate = envelopes(body).find((fields) =>
    GLM_PLAN_EXHAUSTED.has(stringField(fields, 'code') ?? ''),
  );
  if (candidate === undefined) return undefined;
  return usedUp(
    'glm-coding-plan-subscription',
    secondsFromNow(numberField(candidate, 'resets_in_seconds')) ??
      chinaTimeIn(stringField(candidate, 'message') ?? ''),
  );
}

/**
 * Anthropic's codes for an account its billing stops: a spend cap reached
 * (the tier's or a contract's, a 429 typed as a rate limit that waiting
 * does not clear), a linked organization's billing, or a user profile not
 * allowed to bill. A ramp limit (`ramp_limit_exceeded`) is a transient 429
 * and is not here.
 */
const ANTHROPIC_BILLING_STOPPED: ReadonlySet<string> = new Set([
  'enforced_spend_limit_reached',
  'contract_spend_limit_reached',
  'linked_organization_spend_limit_reached',
  'linked_organization_billing_unavailable',
  'user_profile_billing_not_authorized',
]);

/**
 * The account itself is out of credit: OpenAI's `insufficient_quota`,
 * DeepSeek's `insufficient_balance_error`, Anthropic's billing codes
 * (`error.details.error_code`) and its low balance, which has no code.
 */
const creditDepleted = (body: unknown): boolean =>
  envelopes(body).some((candidate) => {
    const type = stringField(candidate, 'type');
    const message = stringField(candidate, 'message')?.toLowerCase() ?? '';
    const { details } = candidate;
    return (
      [stringField(candidate, 'code'), type].includes('insufficient_quota') ||
      type === 'insufficient_balance_error' ||
      (Predicate.isObject(details) &&
        ANTHROPIC_BILLING_STOPPED.has(
          stringField(details, 'error_code') ?? '',
        )) ||
      (type === 'invalid_request_error' &&
        message.includes('credit balance is too low')) ||
      message.includes('exceeded your current quota')
    );
  });

/** How a reply says a plan's quota ran out, given whether the request went
 *  on that plan's own route. */
type PlanLimit = (reply: Reply, onRoute: boolean) => Quota | undefined;

/** Each plan's limit reader, in the order a reply is read. ChatGPT's code
 *  and GLM's are their own, so they are read on any route. */
const PLAN_LIMITS = Object.freeze({
  'chatgpt-subscription': (reply) => chatgptPlanLimit(reply.body),
  'xai-subscription': sharedHostPlanLimit('xai-subscription', XAI_PLAN_LIMIT),
  'kimi-code-subscription': sharedHostPlanLimit(
    'kimi-code-subscription',
    KIMI_CODE_PLAN_LIMIT,
  ),
  'glm-coding-plan-subscription': (reply) => glmPlanLimit(reply.body),
} satisfies Record<PlanRoute, PlanLimit>);

/** The quota a reply says ran out: a plan's first, then the account's credit. */
function exhaustedQuota(reply: Reply, route: BillingRoute): Quota | undefined {
  const quota = Arr.findFirst(Struct.keys(PLAN_LIMITS), (plan) =>
    Option.fromNullishOr(PLAN_LIMITS[plan](reply, plan === route)),
  );
  return Option.getOrElse(quota, () =>
    creditDepleted(reply.body) ? { plan: null } : undefined,
  );
}

/**
 * Where the reply rules out repeating the request that the judged kind's
 * default (`ModelError`) would allow: an overflow, even under a retryable
 * status (a rate limit that mentions tokens is not one to repeat blindly),
 * and a status that cannot succeed again. A failure with no status keeps
 * its kind's default: a reply that could not be read is worth repeating.
 * `undefined` keeps the default.
 */
function notRetryable(reply: Reply, overflow: boolean): false | undefined {
  const { status } = reply;
  const ruledOut =
    overflow || (status !== undefined && !isRetryableStatus(status));
  return ruledOut ? false : undefined;
}

/** A chained request's stored response is missing or past retention. */
const continuationGone = ({ status, message }: Reply): boolean =>
  status === 404 ||
  ((status === 400 || status === undefined) &&
    /previous[_ ]?(response|interaction)/i.test(message) &&
    /not found|expired|no longer|does not exist/i.test(message));

/**
 * The failure's kind, refined by what the reply proves. Only a request that
 * chained on a stored response can have lost it: a 404 on one that chained
 * nothing (a missing model) keeps its kind. A rate limit is its status
 * (429) and a used-up quota its `quota`: neither changes the kind.
 */
function kindOf(
  error: ModelError,
  reply: Reply,
  terminalOverflow: boolean,
  chained: boolean,
): ModelError['kind'] {
  if (terminalOverflow) return 'context-overflow';
  if (chained && continuationGone(reply)) return 'continuation-gone';
  return error.kind;
}

/** The message to show: an overflow's own, the GLM plan's pause, else the reply's. */
function messageOf(reply: Reply, terminalOverflow: boolean): string {
  if (terminalOverflow)
    return reply.message || 'Conversation exceeds the model context window.';
  const busyPlan = envelopes(reply.body).some((fields) =>
    GLM_PLAN_BUSY.has(stringField(fields, 'code') ?? ''),
  );
  return busyPlan
    ? 'GLM Coding Plan rate limit reached. Wait a moment and retry; the plan is still active.'
    : reply.message;
}

/**
 * `error` with the verdict its reply supports, for a binding that bills
 * through `route`, on a request that `chained` on a stored response or not.
 */
export function judgeFailure(
  error: ModelError,
  route: BillingRoute,
  chained: boolean,
): ModelError {
  const reply = readReply(error);
  const overflow = overflowsWindow(error, reply);
  // A retryable status keeps its kind: only a status that cannot succeed
  // again makes an overflow terminal.
  const terminalOverflow =
    overflow &&
    (reply.status === undefined || !isRetryableStatus(reply.status));
  const quota = terminalOverflow ? undefined : exhaustedQuota(reply, route);
  return new ModelError({
    ...error,
    kind: kindOf(error, reply, terminalOverflow, chained),
    message: messageOf(reply, terminalOverflow),
    cause: error.cause,
    // A verdict can rule out a retry, never override the producer's decision
    // not to repeat an operation (such as cancellation of already-finished work).
    retryable:
      quota !== undefined || !error.retryable
        ? false
        : notRetryable(reply, overflow),
    ...(reply.status === undefined ? {} : { status: reply.status }),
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
