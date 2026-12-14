/** Subscription sign-in status, as the model access controllers report it
 *  and every host's account surface shows it, and how its account is named. */
import { Schema } from 'effect';

import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';

/** One account of a subscription: its key, its names, and whether it is
 *  signed in (false: signed out, kept to sign in to again). */
const SubscriptionAccountStatusSchema = Schema.Struct({
  key: Schema.String,
  email: Schema.optional(Schema.String),
  accountId: Schema.optional(Schema.String),
  signedIn: Schema.Boolean,
});

/**
 * Outbound: backend → frontend subscription sign-in status. One shape for
 * every provider: the accounts signed in on this machine, the active one
 * (one of them, absent when none is chosen) and the routing preference.
 * Each holder keys it by its provider.
 */
export const SubscriptionAuthStatusSchema = Schema.Struct({
  accounts: Schema.Array(SubscriptionAccountStatusSchema),
  active: Schema.optional(SubscriptionAccountStatusSchema),
  preferSubscription: Schema.Boolean,
});
export type SubscriptionAuthStatus =
  (typeof SubscriptionAuthStatusSchema)['Type'];

/** The active account when it is signed in: the one the subscription's
 *  models bill now. Undefined: none is, so they need a sign-in. */
export const signedInAccount = (
  status: SubscriptionAuthStatus,
): typeof SubscriptionAccountStatusSchema.Type | undefined =>
  status.active?.signedIn ? status.active : undefined;

/** Whether the subscription pays for its models: an account is in use and
 *  the preference is not turned off. An account in use that is signed out
 *  still counts, so its work asks for a sign-in instead of billing a key. */
export const subscriptionOn = (status: SubscriptionAuthStatus): boolean =>
  status.preferSubscription && status.active !== undefined;

/** The names a session may carry for its account. */
type SubscriptionAccountNames = Pick<
  typeof SubscriptionAccountStatusSchema.Type,
  'email' | 'accountId'
>;

/** What an account is called when its session names none. */
const UNNAMED_ACCOUNT = Object.freeze({
  chatgpt: 'your ChatGPT account',
  grok: 'your Grok account',
} satisfies Record<SubscriptionAuthProvider, string>);

/**
 * How a provider's account is named in user-facing text, from a session, a
 * coordinator status, or the settings wire payload — all of which carry the
 * same optional `email`/`accountId` pair. The email is the identity a user
 * recognizes; the account id is the only other identifier a token may carry.
 */
export function subscriptionAccountLabel(
  provider: SubscriptionAuthProvider,
  account: SubscriptionAccountNames,
): string {
  return account.email ?? account.accountId ?? UNNAMED_ACCOUNT[provider];
}
