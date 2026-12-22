import { isSubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import type { SubscriptionProviderId } from '@texra/controllers/modelAccess/subscriptionProviders';

/**
 * How a subscription sign-in reaches the browser: `auto` opens one and waits
 * on the loopback callback, `no-browser` prints that URL to paste, `device`
 * shows a one-time code. As a request, `auto` also lets the terminal choose
 * a device code (`resolveLoginTransport`).
 */
export type LoginTransport = 'auto' | 'device' | 'no-browser';

/** A `/login` request: one subscription provider and its sign-in transport. */
export interface CliLoginSlashArgs {
  readonly target: SubscriptionProviderId;
  readonly transport: LoginTransport;
}

export type CliLogoutTarget = SubscriptionProviderId | 'all';

export const LOGIN_TRANSPORT_CONFLICT_MESSAGE =
  'Use either --device or --no-browser, not both: --device signs in with a one-time code (no loopback URL), while --no-browser prints the loopback sign-in URL.';

/**
 * The transport a sign-in's flags ask for, `/login`'s and
 * `texra auth <plan> login`'s alike. `--device` and `--no-browser` are
 * distinct transports, not refinements of each other (a device code shows
 * no loopback URL), so both together is `'conflict'`.
 */
export function loginTransportOf(flags: {
  readonly device: boolean;
  readonly noBrowser: boolean;
}): LoginTransport | 'conflict' {
  if (flags.device && flags.noBrowser) return 'conflict';
  return flags.device ? 'device' : flags.noBrowser ? 'no-browser' : 'auto';
}

/** The parsed `/login` arguments; `'conflict'` when both transport flags are
 *  given, undefined when the input is not a `/login` request at all. */
export function parseChatLoginSlashArgs(
  input: string,
): CliLoginSlashArgs | 'conflict' | undefined {
  const positionals: string[] = [];
  const flags = { device: false, noBrowser: false };
  for (const token of input.trim().split(/\s+/).filter(Boolean)) {
    if (token === '--no-browser') flags.noBrowser = true;
    else if (token === '--device') flags.device = true;
    else if (token.startsWith('--')) return undefined;
    else positionals.push(token);
  }
  const [name, ...extra] = positionals;
  if (name === undefined || extra.length > 0) return undefined;
  if (!isSubscriptionAuthProvider(name)) return undefined;
  const transport = loginTransportOf(flags);
  return transport === 'conflict' ? 'conflict' : { target: name, transport };
}
