/**
 * A host attached to one session of `@texra-ai/worldline`: its presentation
 * surface, and its approval handler at work, which requests it is asked
 * (once each) and what is given when it does not answer. A handler that
 * fails or throws denies the request, with the cause logged; one that has not
 * answered yet is waited for, with no deadline.
 */
import {
  Cause,
  Context,
  Effect,
  Fiber,
  FiberMap,
  Option,
  Schema,
  type Scope,
  Stream,
  SubscriptionRef,
} from 'effect';

import {
  attachInteractions,
  Interactions,
  type HostInteractions,
} from '@agent/runtime/HostInteractions';
import { SessionRequests } from '@controllers/session/SessionRequests';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { logFailure, withLogChannel } from '@logger/effectLog';
import { SessionViewAccess } from '@shared/session/runHistory';
import { answerMismatch, type RequestDecision } from '@shared/schemas';
import type { PendingRequest } from '@shared/session/sessionView';
import type { LiveSessionView } from '@shared/session/sessionViews';
import { toErrorMessage } from '@utils/errors/errorMessage';

import type { ApprovalHandler, SessionHost } from './sessions.js';

const CHANNEL = 'agentPackage';

/** The approval handler answered with a decision the request's kind does
 *  not take. */
class DecisionMismatch extends Schema.TaggedError<DecisionMismatch>()(
  'DecisionMismatch',
  { message: Schema.String },
) {}

/** The handler's decision on `pending`, or a denial naming why it gave
 *  none it can use: a failure, a throw, or a decision the request's kind
 *  does not take. It waits as long as the handler does: a person's prompt
 *  carries its own deadline, or none. A withdrawal (the prompt
 *  interrupted, and nothing else) stays one: it is no decision at all; a
 *  handler that also failed as it was withdrawn is reported and denies. */
const decisionOf = (
  host: AnsweringHost,
  pending: PendingRequest,
): Effect.Effect<RequestDecision> =>
  // Called on the host itself: a class-based host keeps its receiver.
  Effect.suspend(() => host.approve(pending)).pipe(
    Effect.flatMap((decision) => {
      const mismatch = answerMismatch(pending, decision);
      return mismatch === null
        ? Effect.succeed(decision)
        : Effect.fail(new DecisionMismatch({ message: mismatch }));
    }),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : logFailure(
            CHANNEL,
            `The approval handler gave no usable decision on request ${pending.requestId}; it is denied`,
          )(cause).pipe(
            Effect.as<RequestDecision>({
              action: 'deny',
              reason: `The approval handler gave no usable decision: ${toErrorMessage(cause)}`,
            }),
          ),
    ),
  );

/**
 * Run once when a request becomes answerable. Return `undefined` for a
 * request the host does not handle. The request keeps its own scope until
 * it leaves the view, even after its program returns.
 */
export const followPendingRequests = Effect.fn('followPendingRequests')(
  function* <R>(
    view: Pick<LiveSessionView, 'requests'>,
    program: (
      request: PendingRequest,
    ) => Effect.Effect<void, never, R> | undefined,
  ): Effect.fn.Return<void, never, R | Scope.Scope> {
    const fibers = yield* FiberMap.make<string>();
    const levels = view.requests.pipe(
      Stream.map((requests) => {
        const byId = new Map<string, PendingRequest>();
        for (const request of requests) byId.set(request.requestId, request);
        return byId;
      }),
      Stream.zipWithPrevious,
    );
    yield* Stream.runForEach(
      levels,
      Effect.fnUntraced(function* ([previous, current]) {
        if (Option.isSome(previous))
          for (const key of previous.value.keys()) {
            if (current.has(key)) continue;
            const held = FiberMap.getUnsafe(fibers, key);
            if (Option.isSome(held)) held.value.interruptUnsafe();
          }
        for (const [key, request] of current) {
          if (Option.isSome(previous) && previous.value.has(key)) continue;
          const handle = program(request);
          if (!handle) continue;
          // Only a returning request waits for its old preview to close.
          // A second withdrawal must not let the next preview overtake it.
          const closing = FiberMap.getUnsafe(fibers, key);
          const active = Effect.scoped(Effect.andThen(handle, Effect.never));
          yield* FiberMap.run(
            fibers,
            key,
            Option.isSome(closing)
              ? Effect.andThen(
                  Effect.uninterruptible(Fiber.await(closing.value)),
                  active,
                )
              : active,
          );
        }
      }),
    );
  },
);

/**
 * Answer the runs' requests of `session` with the host's `approve`, until
 * interrupted: every request a waiting run waits on here (the attention rule
 * every host reads), once, through the session's one `request.decide`. The
 * handler is asked once for a request. A decision the session does not take
 * (one decided meanwhile, by a grant or another surface) is logged: the
 * request leaves the view with its asker. A handler still deciding a
 * request that left the view is interrupted.
 */
const answerRequests = (
  session: Context.Context<SessionServices | SessionRequests>,
  host: AnsweringHost,
): Effect.Effect<void, never, Scope.Scope> => {
  const request = Context.get(session, SessionRequests);
  return followPendingRequests(
    Context.get(session, SessionViewAccess).reader,
    (pending) =>
      decisionOf(host, pending).pipe(
        Effect.flatMap((decision) =>
          request({
            kind: 'request.decide',
            runId: pending.runId,
            requestId: pending.requestId,
            decision,
          }),
        ),
        // The session took no decision: the request was decided meanwhile.
        // An interrupt, a withdrawal, passes.
        Effect.catch((error) =>
          Effect.logInfo(
            `The decision on request ${pending.requestId} was not taken: ${toErrorMessage(error)}`,
          ).pipe(withLogChannel(CHANNEL)),
        ),
      ),
  );
};

/**
 * Attach `host` to `session` for the caller's scope, the session's one host:
 * it presents, and its handler answers the runs' requests, until the scope
 * or the session closes. A host with a handler can answer whatever its
 * surface says.
 */
export const attachHost = Effect.fn('attachHost')(function* (
  session: Context.Context<SessionServices | SessionRequests>,
  host: SessionHost,
): Effect.fn.Return<void, never, Scope.Scope> {
  const interactions = Context.get(session, Interactions);
  yield* attachInteractions(interactions, overlay(host));
  if (!answers(host)) return;
  // The session detaches its host as it closes: the answerer ends then, and
  // closing its scope interrupts every prompt still out, so none decides
  // against it.
  yield* Effect.forkScoped(
    Effect.scoped(answerRequests(session, host)).pipe(
      Effect.raceFirst(
        SubscriptionRef.changes(interactions.host).pipe(
          Stream.filter(Option.isNone),
          Stream.runHead,
        ),
      ),
    ),
  );
});

/** A host that answers the runs' requests. */
type AnsweringHost = SessionHost & { readonly approve: ApprovalHandler };

const answers = (host: SessionHost): host is AnsweringHost =>
  host.approve !== undefined;

/**
 * `host` as the session's attachment sees it: its presentation members,
 * bound to it (a class-based host keeps its prototype's methods and private
 * state), and, for a host that answers, `approvalPromptsUnavailable: false`.
 */
function overlay(host: SessionHost): HostInteractions {
  return {
    ...(host.emit && { emit: host.emit.bind(host) }),
    approvalPromptsUnavailable: answers(host)
      ? false
      : host.approvalPromptsUnavailable === true,
  };
}
