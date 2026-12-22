/**
 * Canonical user-facing vocabulary for how model calls are paid for.
 *
 * Model calls billed to your own provider accounts are "your own API keys".
 * Settings pickers, compact status labels, and model availability messages
 * import these strings instead of paraphrasing the internal enum values,
 * which stay wire identifiers and never reach the screen.
 */

import {
  transcriptText,
  type ErrorRow,
  type TranscriptText,
} from '@texra-ai/worldline/transcript';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import {
  signedInAccount,
  subscriptionAccountLabel,
  type SubscriptionAuthStatus,
} from '@texra/shared/model/subscriptionAuthStatus';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import {
  chatgptPlanName,
  providerDisplayName,
  type KeyPlanRoute,
  type PlanRoute,
} from '@texra-ai/llm';
import type {
  ModelAvailabilityKind,
  ModelFailure,
  SubscriptionAuthProvider,
  TokenUsageStats,
  UsageRoute,
} from '@texra-ai/worldline/schemas';
import {
  formatCostUsd,
  formatResetDuration,
  joinFacts,
  modelFailureMessage,
  subscriptionOn,
  truncateSummary,
  usedUpPlanOf,
} from '@texra-ai/worldline/schemas';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';

/** A key plan's names: its display name, and that name as a subscription. */
const codingPlanNames = (route: KeyPlanRoute) => {
  const { displayName } = codingPlanForUsageRoute(route);
  return { plan: `${displayName} subscription`, compact: displayName };
};

/**
 * Each plan a model call can bill through, as a person knows it: its name,
 * which a used-up plan is called by, the name where width is short, and what
 * the model takes with the plan's switch off, which a retry moves onto once
 * the plan is used up. Keyed by the route that bills through the plan, the
 * route the harness's failure and fallback notice record.
 */
const PLAN_NAMES = Object.freeze({
  'chatgpt-subscription': {
    plan: SUBSCRIPTION_AUTH_COPY.chatgpt.subscriptionLabel,
    compact: SUBSCRIPTION_AUTH_COPY.chatgpt.label,
    fallback: 'your own OpenAI API key',
  },
  'xai-subscription': {
    plan: SUBSCRIPTION_AUTH_COPY.grok.subscriptionLabel,
    compact: SUBSCRIPTION_AUTH_COPY.grok.label,
    fallback: 'your own xAI API key',
  },
  'kimi-code-subscription': {
    ...codingPlanNames('kimi-code-subscription'),
    fallback: 'your own Moonshot API key',
  },
  'glm-coding-plan-subscription': {
    ...codingPlanNames('glm-coding-plan-subscription'),
    fallback: 'the regular GLM endpoint',
  },
} satisfies Record<
  PlanRoute,
  { plan: string; compact: string; fallback: string }
>);

/** `route`'s plan where width is short. */
export function planCompactName(route: PlanRoute): string {
  return PLAN_NAMES[route].compact;
}

/** What a model of `route`'s plan takes with the plan's switch off. */
export function planFallbackName(route: PlanRoute): string {
  return PLAN_NAMES[route].fallback;
}

/** The account each subscription session signs in to, by the route it
 *  bills: its switch and its sign-in, which a lapsed session names. */
const SESSION_ACCOUNTS = Object.freeze({
  'chatgpt-subscription': SUBSCRIPTION_AUTH_COPY.chatgpt,
  'xai-subscription': SUBSCRIPTION_AUTH_COPY.grok,
});

/** The words for each availability kind but a subscription's, which its
 *  plan names. */
const AVAILABILITY_LABEL = Object.freeze({
  'provider-key': 'API key set',
  'missing-key': 'Missing API key',
  'needs-sign-in': 'Sign in required',
  'session-unreadable': 'Session unreadable',
  'key-unreadable': 'API key unreadable',
  unserved: 'Unavailable',
  'unknown-model': 'Unknown model',
} satisfies Record<
  Exclude<ModelAvailabilityKind, 'subscription-access'>,
  string
>);

/** A model option's availability as a person reads it: the plan that pays
 *  for it (a subscription's, or a coding plan its key bills through), else
 *  the kind. */
export function modelAvailabilityLabel({
  availability,
  usageRoute,
}: {
  readonly availability: ModelAvailabilityKind;
  readonly usageRoute?: PlanRoute;
}): string {
  if (usageRoute !== undefined) return PLAN_NAMES[usageRoute].plan;
  return availability === 'subscription-access'
    ? 'Subscription'
    : AVAILABILITY_LABEL[availability];
}

/** How much of a provider's own message the words quote. Some answer with a
 *  whole page; the row's details hold all of it. */
const DETAIL_MAX_LENGTH = 200;

/** Why a model call failed, and what the person can do about it. */
interface FailureWords {
  readonly reason: string;
  readonly remedy?: string;
}

/**
 * A model call's failure as a person reads it, from the verdict the run
 * recorded. One case per class of failure someone acts on differently: a
 * subscription that could not bill, a used-up plan or credit, a rejected
 * credential, a conversation too long for the model, a provider that is busy
 * or down, and the network. What the provider said itself is quoted only
 * where the verdict says no more.
 *
 * `at` is when the call failed, where the words are read later than that: a
 * reset is then a date, since a wait would be counted from the wrong time.
 */
function modelFailureWords(failure: ModelFailure, at?: number): FailureWords {
  const detail = truncateSummary(failure.message, DETAIL_MAX_LENGTH).replace(
    /\.$/,
    '',
  );
  if (failure.source === 'route') {
    if (failure.session === undefined) return { reason: failure.message };
    const { subscriptionLabel, signInLabel } =
      SESSION_ACCOUNTS[failure.session.route];
    const remedy = failure.session.needsReauth
      ? `${signInLabel} again`
      : 'Try again in a moment';
    return {
      reason: `${subscriptionLabel} unavailable: ${detail}.`,
      remedy: `${remedy}, or turn off "${subscriptionLabel}".`,
    };
  }
  const { quota, status } = failure;
  const provider =
    failure.provider === undefined
      ? 'The provider'
      : providerDisplayName(failure.provider);
  const used = usedUpPlanOf(failure);
  if (used !== undefined) {
    const { plan, fallback } = PLAN_NAMES[used.plan];
    const reset = resetText(used.resetsInMs, at);
    return {
      reason: `${plan} usage limit reached.${reset}`,
      remedy: `Switch to ${fallback} to keep working, or wait until the limit resets.`,
    };
  }
  if (quota !== undefined)
    return {
      reason: `${provider} says this account is out of credit or over its spending limit.`,
      remedy: 'Add credit with the provider, or switch to another model.',
    };
  const code = status === undefined ? '' : ` (${status})`;
  if (failure.kind === 'authentication')
    return {
      reason: `${provider} rejected the credentials${code}.`,
      remedy: 'Check the API key or sign in again.',
    };
  if (failure.kind === 'context-overflow')
    return {
      reason: 'This conversation is too long for the model.',
      remedy:
        'Trying again sends the same request. Switch to a model with a larger context window, or start a new task.',
    };
  if (failure.kind === 'transport')
    return {
      reason: `Could not reach ${failure.provider === undefined ? 'the provider' : provider}: ${detail}.`,
      remedy: 'Check your connection, then try again.',
    };
  if (status === 429)
    return {
      reason: `${provider} is limiting requests${code}: ${detail}.`,
      remedy: 'Wait a moment, then try again.',
    };
  if (status !== undefined && status >= 500)
    return {
      reason: `${provider} could not answer${code}: ${detail}.`,
      remedy: 'This is usually temporary. Try again in a moment.',
    };
  return { reason: `${provider} rejected the request${code}: ${detail}.` };
}

/** When a used-up plan resets, as a sentence: a date where the words are
 *  read after the failure (`at`), else the wait. */
function resetText(resetsInMs: number | undefined, at?: number): string {
  if (resetsInMs === undefined) return '';
  return at === undefined
    ? ` Resets in ${formatResetDuration(resetsInMs)}.`
    : ` Resets ${formatShortDateTime(at + resetsInMs)}.`;
}

/** Why a model call failed, without what to do about it. */
export const modelFailureReason = (failure: ModelFailure): string =>
  modelFailureWords(failure).reason;

/** A model call's failure and what to do about it ({@link modelFailureWords}). */
function modelFailureText(failure: ModelFailure, at?: number): string {
  const { reason, remedy } = modelFailureWords(failure, at);
  return remedy === undefined ? reason : `${reason} ${remedy}`;
}

/** A failure a host shows: a model call's in {@link modelFailureText}'s
 *  words, any other in its own. */
export function shownFailureText({
  message,
  failure,
}: {
  readonly message: string;
  readonly failure?: ModelFailure;
}): string {
  return failure === undefined ? message : modelFailureText(failure);
}

/**
 * An error row as a person reads it: its headline, and its details as one
 * `key: value` line each (the block a copy or a full-output reader takes). A
 * model failure reads in {@link modelFailureText}'s words, as the headline
 * where the row's own is only the harness's plain words for it, else under
 * it; its `message` detail is what the provider said.
 */
export function errorRowText({
  summary,
  details,
  failure,
  timestamp,
}: ErrorRow): {
  readonly summary: string;
  /** Why the request failed, when the summary does not say it. */
  readonly reason: string | undefined;
  readonly detailText: TranscriptText;
} {
  let headline = summary.full;
  let reason: string | undefined;
  if (failure !== undefined) {
    const words = modelFailureText(failure, timestamp);
    if (headline === modelFailureMessage(failure)) headline = words;
    else reason = words;
  }
  const said = failure?.source === 'model' ? failure.message : '';
  return {
    summary: headline,
    reason,
    detailText: transcriptText(
      details
        .flatMap(({ key, value }) => {
          const shown = failure && key === 'message' ? said : value;
          return shown === '' ? [] : [`${key}: ${shown}`];
        })
        .join('\n'),
    ),
  };
}

/** Model calls paid for by your own provider accounts. */
export const OWN_API_KEYS = Object.freeze({
  /** Standalone display name, e.g. a section heading or detailed status. */
  label: 'Your own API keys',
  /** Width-constrained badge or status label. */
  compactLabel: 'API keys',
  /** Same name inside a sentence. */
  inline: 'your own API keys',
  /** Model-access picker option. */
  option: Object.freeze({
    label: 'Use your own API keys',
  }),
} as const);

/** What pays for a model no subscription or coding plan covers, as the
 *  last line of an account-and-access summary. */
export const OTHERWISE_OWN_API_KEYS = `Otherwise: ${OWN_API_KEYS.label}`;

/** Whether a plan pays for its models, and the credential it has or lacks. */
const planStatusText = (on: boolean, credential: string): string =>
  joinFacts([on ? 'On' : 'Off', credential]);

/** A subscription's status, wherever a person reads it. */
export function subscriptionStatusText(
  provider: SubscriptionAuthProvider,
  status: SubscriptionAuthStatus,
): string {
  const account = signedInAccount(status);
  return planStatusText(
    subscriptionOn(status.preferSubscription, status),
    account ? subscriptionAccountLabel(provider, account) : 'sign in required',
  );
}

/** A coding plan's status, wherever a person reads it. */
export const codingPlanStatusText = (plan: {
  readonly on: boolean;
  readonly keySet: boolean;
}): string =>
  planStatusText(plan.on, plan.keySet ? 'key configured' : 'key required');

/** What the link to a plan's credits page reads. */
export const PLAN_CREDITS_DOC_LABEL = 'About plan API credits';

/** One plan's API-credit reminder: the hint under its provider's key row
 *  and the page that carries the amounts, which change. */
export interface PlanCredits {
  readonly hint: string;
  readonly docUrl: string;
}

/**
 * The reminders beside a provider key for consumer plans that include API
 * credits, keyed by the provider whose key spends them. Claude Max and Team
 * plans include monthly Claude API credits, spent through an ordinary Console
 * API key once a Console organization is linked to the plan. ChatGPT Pro and
 * Business plans include monthly OpenAI API credits, claimed in ChatGPT's
 * billing settings for an API organization the subscriber owns and spent
 * through an ordinary OpenAI API key; the ChatGPT sign-in (Codex) does not
 * draw on them. Amounts stay on the linked pages because they change.
 */
const PLAN_CREDITS: Readonly<Record<string, PlanCredits>> = Object.freeze({
  anthropic: {
    hint: 'Claude Max and Team plans include monthly API credits.',
    docUrl:
      'https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers',
  },
  openai: {
    hint: 'ChatGPT Pro and Business plans include monthly API credits.',
    docUrl:
      'https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions',
  },
});

/** The plan-credits reminder for `provider`'s key, or undefined when no
 *  consumer plan of that provider includes API credits. */
export function planCreditsHint(provider: string): PlanCredits | undefined {
  return PLAN_CREDITS[provider];
}

/** User-facing labels for a {@link UsageRoute}. `label` is the detailed
 *  payment name and `compactLabel` its width-constrained badge name. Hosts
 *  share this contract so payment attribution and compact copy cannot drift. */
interface UsageRouteBadge {
  readonly label: string;
  readonly compactLabel: string;
}

/** Whether a plan pays for the route's calls: every route but the user's
 *  own API keys. */
export function isPlanRoute(route: UsageRoute | undefined): boolean {
  return route !== undefined && route !== 'api-key';
}

/**
 * Map a usage route to its display badge, or undefined when the route is
 * unknown/unset. `plan` is the route's own plan word when it carries one
 * (today only the ChatGPT subscription does); naming the tier is what keeps
 * a subscription call from reading as "free", which users read as "this call
 * was not covered by anything".
 */
export function usageRouteBadge(
  route: UsageRoute | undefined,
  plan?: string,
): UsageRouteBadge | undefined {
  if (route === undefined) return undefined;
  if (route === 'api-key')
    return {
      label: OWN_API_KEYS.inline,
      compactLabel: OWN_API_KEYS.compactLabel,
    };
  if (route === 'claude-subscription')
    return { label: 'Claude subscription', compactLabel: 'Claude' };
  const tier =
    route === 'chatgpt-subscription' ? chatgptPlanName(plan) : undefined;
  const { plan: label, compact } = PLAN_NAMES[route];
  return tier === undefined
    ? { label, compactLabel: compact }
    : { label: `${compact} ${tier}`, compactLabel: `${compact} ${tier}` };
}

/**
 * One sentence stating what a usage record cost and who paid for it, decided
 * once for every surface: a subscription route with zero cost is included in
 * its plan, a known route is billed through its payment name, and an unknown
 * route is the bare amount. A caller that omits the line for a session that
 * never reached a model tests that itself.
 *
 * A covered call never says "free": the user is paying for the plan, and
 * "free" reads as "nothing paid for this".
 */
export function usageCostLabel({
  cost,
  usageRoute,
  usagePlan,
}: Pick<TokenUsageStats, 'cost' | 'usageRoute' | 'usagePlan'>): string {
  const amount = formatCostUsd(cost);
  const badge = usageRouteBadge(usageRoute, usagePlan);
  if (!badge) return amount;
  return isPlanRoute(usageRoute) && cost === 0
    ? `Included in ${badge.label}`
    : `${amount} via ${badge.label}`;
}
