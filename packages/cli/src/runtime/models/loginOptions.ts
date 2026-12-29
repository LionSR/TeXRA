import { isSubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import type { SubscriptionProviderId } from '@texra/controllers/modelAccess/subscriptionProviders';

/** A `/login` request. Whether the sign-in shows a link or a one-time code
 *  is the provider's own; a request only says whether a link may be opened
 *  here. */
export interface CliLoginSlashArgs {
  readonly target: SubscriptionProviderId;
  readonly openBrowser: boolean;
}

export type CliLogoutTarget = SubscriptionProviderId | 'all';

/** The parsed `/login` arguments; undefined when the input is not a `/login`
 *  request at all. */
export function parseChatLoginSlashArgs(
  input: string,
): CliLoginSlashArgs | undefined {
  const positionals: string[] = [];
  let openBrowser = true;
  for (const token of input.trim().split(/\s+/).filter(Boolean)) {
    if (token === '--no-browser') openBrowser = false;
    else if (token.startsWith('--')) return undefined;
    else positionals.push(token);
  }
  const [name, ...extra] = positionals;
  if (name === undefined || extra.length > 0) return undefined;
  if (!isSubscriptionAuthProvider(name)) return undefined;
  return { target: name, openBrowser };
}
