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
  joinFacts,
  modelFailureMessage,
  subscriptionOn,
  usageLimitMessage,
  usedUpPlanOf,
} from '@texra-ai/worldline/schemas';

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

/**
 * A model call's failure as a person reads it, from the verdict the run
 * recorded: a used-up plan (the plan, its tier and when it resets), or a
 * subscription that could not bill (the session's failure, and whether a
 * sign-in fixes it), in these words; any other failure in the harness's
 * plain words, with what to do about a credential the provider rejected.
 */
function modelFailureText(failure: ModelFailure): string {
  if (failure.source === 'route' && failure.session !== undefined) {
    const { subscriptionLabel, signInLabel } =
      SESSION_ACCOUNTS[failure.session.route];
    const remedy = failure.session.needsReauth
      ? `${signInLabel} again`
      : 'Try again in a moment';
    const detail = failure.message.endsWith('.')
      ? failure.message
      : `${failure.message}.`;
    return `${subscriptionLabel} unavailable: ${detail} ${remedy}, or turn off "${subscriptionLabel}".`;
  }
  const used = usedUpPlanOf(failure);
  if (used !== undefined) return usageLimitMessage(used, PLAN_NAMES[used.plan]);
  const plain = modelFailureMessage(failure);
  return failure.source === 'model' && failure.kind === 'authentication'
    ? `${plain.replace(/\.$/, '')}. Check the API key or sign in again.`
    : plain;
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
 * model failure reads in {@link modelFailureText}'s words wherever the row
 * shows the harness's plain words for it: its headline, or its `message`
 * detail.
 */
export function errorRowText({ summary, details, failure }: ErrorRow): {
  readonly summary: string;
  /** Why the request failed, when the summary does not say it. */
  readonly reason: string | undefined;
  readonly detailText: TranscriptText;
} {
  const plain =
    failure === undefined ? undefined : modelFailureMessage(failure);
  const worded = (text: string): string =>
    failure !== undefined && text === plain ? modelFailureText(failure) : text;
  return {
    summary: worded(summary.full),
    reason:
      failure === undefined || summary.full === plain
        ? undefined
        : modelFailureText(failure),
    detailText: transcriptText(
      details
        .map(
          ({ key, value }) =>
            `${key}: ${key === 'message' ? worded(value) : value}`,
        )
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
