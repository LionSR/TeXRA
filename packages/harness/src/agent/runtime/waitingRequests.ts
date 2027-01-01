/**
 * The requests a session's runs wait on a person for, and whether anyone
 * here can answer one. What a run does needs no one's leave, so the only
 * requests that reach here are a person's (`requests.ts` says which). One is
 * held here alone, in memory, and published to the session view's local
 * snapshot. One value per session, served as its `Approvals`.
 */
import { Deferred, Effect, Option, Ref, SubscriptionRef } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import {
  answerMismatch,
  type RequestDecision,
  type RunId,
} from '@shared/schemas';
import { Rejected } from '@shared/session/runtimeRequest';
import type {
  SessionApprovals,
  WaitingRequest,
} from '@shared/session/sessionApprovals';
import type { PendingRequest } from '@shared/session/sessionView';

import { Interactions } from './HostInteractions';

const CHANNEL = 'requests';

/** A waiting request with the answer its asker waits on. */
interface Waiting extends WaitingRequest {
  readonly answer: Deferred.Deferred<RequestDecision>;
}

/** The session's approvals over its host. `answeredFromView` says whether,
 *  with no host attached, a person answers from the view. `list` publishes
 *  the requests waiting here, whole, each time one starts or stops waiting:
 *  what the session's view lists. It reads them as it publishes, so the last
 *  to publish publishes the newest. */
export const sessionApprovals = (
  answeredFromView: boolean,
  list: (requests: () => readonly PendingRequest[]) => Effect.Effect<void>,
): Effect.Effect<SessionApprovals, never, Interactions> =>
  Effect.gen(function* () {
    const { host } = yield* Interactions;
    // An attached host says whether it answers; one that says nothing
    // leaves it to the session's open.
    const answerable = (): boolean =>
      !(
        Option.getOrUndefined(SubscriptionRef.getUnsafe(host))
          ?.approvalPromptsUnavailable ?? !answeredFromView
      );
    // In the order they were asked; each one leaves as its asker stops
    // waiting.
    const waiting = yield* Ref.make<ReadonlyMap<string, Waiting>>(new Map());
    const publish = list(() =>
      Array.from(Ref.getUnsafe(waiting).values(), ({ request }) => request),
    );
    /** Stop listing the request, and return it if it was still waiting. */
    const take = (runId: RunId, requestId: string) =>
      Ref.modify(waiting, (all) => {
        const held = all.get(requestId);
        if (held?.request.runId !== runId) return [undefined, all];
        const rest = new Map(all);
        rest.delete(requestId);
        return [held, rest];
      }).pipe(Effect.tap((held) => (held ? publish : Effect.void)));
    const waitingNow = (runId: RunId, requestId: string) =>
      Effect.map(Ref.get(waiting), (all) => {
        const held = all.get(requestId);
        return held?.request.runId === runId ? held : undefined;
      });
    /** List `request` where a person can answer it. */
    const open = (
      request: Parameters<SessionApprovals['ask']>[0],
      preview: WaitingRequest['preview'],
    ) =>
      Effect.gen(function* () {
        // A restarted call may ask again under the same call id.
        // An answer from the previous window must reach only its own request.
        const held: Waiting = {
          request: { ...request, requestId: crypto.randomUUID() },
          preview,
          answer: yield* Deferred.make<RequestDecision>(),
        };
        yield* Ref.update(waiting, (all) =>
          new Map(all).set(held.request.requestId, held),
        );
        yield* publish;
        return held;
      });
    return {
      get answerable() {
        return answerable();
      },
      ask: (request, preview) =>
        Effect.suspend((): Effect.Effect<RequestDecision> => {
          if (!answerable()) {
            const reason =
              'Interactive approval requires a prompt; this run cannot present one.';
            return Effect.logWarning(
              `Denied ${request.payload.kind} request on run ${request.runId}. ${reason}`,
            ).pipe(
              withLogChannel(CHANNEL),
              Effect.as({ action: 'deny', reason }),
            );
          }
          return Effect.acquireUseRelease(
            open(request, preview),
            ({ answer }) => Deferred.await(answer),
            // An asker that stops unanswered leaves here.
            (held) => take(request.runId, held.request.requestId),
          );
        }),
      waiting: waitingNow,
      answer: (runId, requestId, decision) =>
        Effect.gen(function* () {
          const asked = yield* waitingNow(runId, requestId);
          if (asked === undefined) return false;
          const reason = answerMismatch(asked.request, decision);
          if (reason) return yield* new Rejected({ reason });
          // An answered request stops waiting before its asker wakes:
          // nothing lists or answers it twice.
          return yield* take(runId, requestId).pipe(
            Effect.flatMap((held) =>
              held === undefined
                ? Effect.succeed(false)
                : Deferred.succeed(held.answer, decision),
            ),
            Effect.uninterruptible,
          );
        }),
    };
  });
