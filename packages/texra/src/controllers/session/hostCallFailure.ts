/**
 * The one failure tag a GUI host's capability names (`hostFailure`), and
 * `fromHost`, which lifts a host API that still answers with a promise (a
 * VS Code command, an editor API, an Electron dialog) at the host edge
 * rather than at the depth that calls it. `hostFailure` passes a request
 * rejection the callee already worded through as itself and tags every
 * other failure with the member it came from, so the bridge can tell a
 * request rejection from a defect; `fromHost` and `fromHostSync` tag every
 * promise rejection, since a host API raises no request rejection.
 * `openLink` is the one wording of a browser open that failed.
 */
import { Effect } from 'effect';

import type { ProcessServices } from '@texra-ai/worldline/host';
import type { StorageFs, WorkspaceFs } from '@texra-ai/worldline/plugins';
import {
  toErrorMessage,
  Cancelled,
  Rejected,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import { HostFailed, type ExternalOpener } from '@texra/hosts/uiHosts';

/**
 * How a host's request handler fails: with a tagged error, always. The three
 * {@link RequestRejection}s reach the surface as themselves; every other tag
 * is a defect the bridge logs and answers `Internal`, but a named one, so
 * the log says which capability produced it. The bound is structural
 * because the tags a host raises are its own (its lifted capabilities, its
 * preview host, its housekeeping); what every host owes this channel is
 * that each is a tag, so a bare `new Error(...)` cannot reach the bridge.
 */
export interface HostCommandFailure extends Error {
  readonly _tag: string;
}

/** A verb a host binds: it runs on the fiber the window's dispatch owns, and
 *  its failure is the value the case answers with. */
export type HostVerb<A> = Effect.Effect<
  A,
  HostCommandFailure,
  ProcessServices | StorageFs | WorkspaceFs
>;

/** A request's rejection, as opposed to its defect: the three a handler may
 *  answer the surface with. */
export type RequestRejection = Cancelled | Unavailable | Rejected;

/** Whether a failure is one of the three the bridge answers on the wire. */
export function isRequestRejection(error: unknown): error is RequestRejection {
  return (
    error instanceof Cancelled ||
    error instanceof Unavailable ||
    error instanceof Rejected
  );
}

/** A host member's failure in the cause's own words, for a member that
 *  raises no request rejection. `what` says what the user was denied ("The
 *  log could not be copied") and goes before those words. */
export function hostFailed(
  member: string,
  cause: unknown,
  what?: string,
): HostFailed {
  const words = toErrorMessage(cause);
  return new HostFailed({
    member,
    message: what === undefined ? words : `${what}: ${words}`,
    cause,
  });
}

/** How a host call's failure is worded, whatever shape it arrived in. */
export function hostFailure(
  member: string,
  cause: unknown,
): HostFailed | RequestRejection {
  return isRequestRejection(cause) ? cause : hostFailed(member, cause);
}

/** A host capability that still answers with a promise, lifted once and
 *  named through {@link hostFailed}: a host API raises no request rejection,
 *  so its every promise rejection is the member's failure. */
export function fromHost<A>(
  member: string,
  call: () => PromiseLike<A>,
  what?: string,
): Effect.Effect<A, HostFailed> {
  return Effect.tryPromise({
    try: call,
    catch: (cause) => hostFailed(member, cause, what),
  });
}

/** {@link fromHost} for a host API that answers at once and may throw. */
export function fromHostSync<A>(
  member: string,
  call: () => A,
  what?: string,
): Effect.Effect<A, HostFailed> {
  return Effect.try({
    try: call,
    catch: (cause) => hostFailed(member, cause, what),
  });
}

/** A page in the browser through a host's `open`; one the host would not
 *  open is a rejection in the host's words, so the view shows which address
 *  did not open. */
export function openLink(
  open: ExternalOpener['openExternal'],
  url: string,
): Effect.Effect<void, Rejected> {
  return open(url).pipe(
    Effect.mapError((failed) => new Rejected({ reason: failed.message })),
  );
}
