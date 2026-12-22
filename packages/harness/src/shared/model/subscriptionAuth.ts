/**
 * The subscription providers, as a settings view signs in and out of them:
 * the one spelling of a provider id everywhere. What a person calls each
 * subscription and its sign-in is an app's copy; the harness's own failure
 * text names a subscription by the provider it bills.
 */
import { Struct } from 'effect';
import type { CredentialRoute } from '@texra-ai/llm';

/** A plan that bills a signed-in subscription session. */
export type SessionPlanRoute = Extract<
  CredentialRoute,
  { kind: 'session' }
>['plan'];

/**
 * The route each provider's session bills, which names its account
 * (`SubscriptionAccounts`). The ids are stable.
 */
export const SUBSCRIPTION_ROUTES = Object.freeze({
  chatgpt: 'chatgpt-subscription',
  grok: 'xai-subscription',
}) satisfies Readonly<Record<string, SessionPlanRoute>>;

type AssertNever<T extends never> = T;
/** Every session plan has a sign-in: a plan added to llm without a row
 *  above fails here. */
type _EverySessionPlanSignsIn = AssertNever<
  Exclude<
    SessionPlanRoute,
    (typeof SUBSCRIPTION_ROUTES)[SubscriptionAuthProvider]
  >
>;

export type SubscriptionAuthProvider = keyof typeof SUBSCRIPTION_ROUTES;

export const SUBSCRIPTION_AUTH_PROVIDERS = Object.freeze(
  Struct.keys(SUBSCRIPTION_ROUTES),
);

/**
 * Whether a session plan pays for its models: its switch is on and an
 * account is in use. A signed-out account in use counts, and so does a
 * status that could not be read (undefined): its models ask for a sign-in
 * and never bill the user's API key unasked.
 */
export const subscriptionOn = (
  preferred: boolean,
  status: { readonly active?: unknown } | undefined,
): boolean =>
  preferred && (status === undefined || status.active !== undefined);

/** Whether `id` names one of {@link SUBSCRIPTION_AUTH_PROVIDERS}. */
export const isSubscriptionAuthProvider = (
  id: string,
): id is SubscriptionAuthProvider =>
  SUBSCRIPTION_AUTH_PROVIDERS.some((provider) => provider === id);
