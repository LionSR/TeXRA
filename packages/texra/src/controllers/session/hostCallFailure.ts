/**
 * The one failure tag a GUI host's capability names (`hostFailure`), and
 * `fromHost`, which lifts a host API that still answers with a promise (a
 * VS Code command, an editor API, an Electron dialog) at the host edge
 * rather than at the depth that calls it. `hostFailure` passes a request
 * rejection the callee already worded through as itself and tags every
 * other failure with the member it came from, so the bridge can tell a
 * request rejection from a defect; `fromHost` and `fromHostSync` tag every
 * promise rejection, since a host API raises no request rejection.
 * `hostAnswer` is how the bridge answers any of them. `draftFailure` words
 * what a request on a draft (dictation, polish) failed with.
 */
import { Effect } from 'effect';

import {
  classifyAgentError,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import {
  toErrorMessage,
  Cancelled,
  Rejected,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import { HostFailed } from '@texra/hosts/uiHosts';
import { shownModelFailure } from '@ui/copy/modelAccess';
import type { ApiKeyProviderId } from '@texra-ai/llm';

/**
 * How a host's request handler fails: with a tagged error, always. The three
 * {@link RequestRejection}s reach the surface as themselves, a
 * {@link HostFailed} as a rejection in its own words ({@link hostAnswer}),
 * and every other tag is a defect the bridge logs and answers `Internal`. The bound is structural
 * because the tags a host raises are its own (its lifted capabilities, its
 * preview host, its housekeeping); what every host owes this channel is
 * that each is a tag, so a bare `new Error(...)` cannot reach the bridge.
 */
export interface HostCommandFailure extends Error {
  readonly _tag: string;
}

/** A verb a host binds: it runs on the fiber the window's dispatch owns, and
 *  its failure is the value the case answers with. */
export type HostVerb<A> = Effect.Effect<A, HostCommandFailure, ProcessServices>;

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

/**
 * The rejection a request on a draft answers with, logged after `what`: a
 * model request's failure in the words a run's has on every host, any other
 * in its own. `provider` names whom the request went to, where the failure
 * itself does not say.
 */
export const draftFailure =
  (what: string, provider?: ApiKeyProviderId) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, Rejected, R> =>
    Effect.catch(self, (error) => {
      const failed = classifyAgentError(error);
      const reason =
        failed.kind === 'model'
          ? shownModelFailure({
              ...(provider && { provider }),
              ...failed.failure,
            })
          : failed.message;
      return Effect.logError(`${what}: ${reason}`).pipe(
        Effect.annotateLogs({ data: error }),
        Effect.andThen(Effect.fail(new Rejected({ reason }))),
      );
    });

/**
 * What the surface hears for a host handler's failure. A rejection is the
 * answer as it is. A host capability that failed is a rejection in its own
 * words, which say what the person was denied (a file that would not open,
 * an address the browser refused), logged under the member that raised it.
 * Anything else is a defect, for the bridge to log and answer `Internal`.
 */
export function hostAnswer(
  error: HostCommandFailure,
): Effect.Effect<never, RequestRejection> {
  if (isRequestRejection(error)) return Effect.fail(error);
  if (error instanceof HostFailed)
    return Effect.logWarning(
      `Host ${error.member} failed: ${error.message}`,
    ).pipe(
      Effect.andThen(Effect.fail(new Rejected({ reason: error.message }))),
    );
  return Effect.die(error);
}
