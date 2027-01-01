/**
 * The questions a session's runs wait on a person for, and whether anyone
 * here can answer one. They are the only thing a run asks: what it does needs
 * no one's leave. One is held here alone, in memory, and published to the
 * session view's local snapshot. One value per session, served as its
 * `Questions`.
 */
import { Deferred, Effect, Option, Ref, SubscriptionRef } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import type { RequestDecision, RunId } from '@shared/schemas';
import type { SessionQuestions } from '@shared/session/sessionQuestions';
import type { PendingRequest } from '@shared/session/sessionView';

import { Interactions } from './HostInteractions';

const CHANNEL = 'questions';

/** A waiting question with the answer its asker waits on. */
interface Waiting {
  readonly request: PendingRequest;
  readonly answer: Deferred.Deferred<RequestDecision>;
}

/** The session's questions over its host. `answeredFromView` says whether,
 *  with no host attached, a person answers from the view. `list` publishes
 *  the questions waiting here, whole, each time one starts or stops waiting:
 *  what the session's view lists. It reads them as it publishes, so the last
 *  to publish publishes the newest. */
export const sessionQuestions = (
  answeredFromView: boolean,
  list: (requests: () => readonly PendingRequest[]) => Effect.Effect<void>,
): Effect.Effect<SessionQuestions, never, Interactions> =>
  Effect.gen(function* () {
    const { host } = yield* Interactions;
    // An attached host says whether it answers; one that says nothing
    // leaves it to the session's open.
    const answerable = (): boolean =>
      !(
        Option.getOrUndefined(SubscriptionRef.getUnsafe(host))
          ?.questionsUnavailable ?? !answeredFromView
      );
    // In the order they were asked; each one leaves as its asker stops
    // waiting.
    const waiting = yield* Ref.make<ReadonlyMap<string, Waiting>>(new Map());
    const publish = list(() =>
      Array.from(Ref.getUnsafe(waiting).values(), ({ request }) => request),
    );
    /** Stop listing the question, and return it if it was still waiting. */
    const take = (runId: RunId, requestId: string) =>
      Ref.modify(waiting, (all) => {
        const held = all.get(requestId);
        if (held?.request.runId !== runId) return [undefined, all];
        const rest = new Map(all);
        rest.delete(requestId);
        return [held, rest];
      }).pipe(Effect.tap((held) => (held ? publish : Effect.void)));
    /** List `request` where a person can answer it. */
    const open = Effect.fnUntraced(function* (
      request: Omit<PendingRequest, 'requestId'>,
    ) {
      // A restarted call may ask again under the same call id.
      // An answer from the previous window must reach only its own request.
      const held: Waiting = {
        request: { ...request, requestId: crypto.randomUUID() },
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
      ask: (runId, request) =>
        Effect.suspend((): Effect.Effect<RequestDecision> => {
          if (!answerable()) {
            const reason = 'This run has nobody it can ask.';
            return Effect.logWarning(
              `Denied a question of run ${runId}. ${reason}`,
            ).pipe(
              withLogChannel(CHANNEL),
              Effect.as({ action: 'deny', reason }),
            );
          }
          return Effect.acquireUseRelease(
            open({ runId, ...request }),
            ({ answer }) => Deferred.await(answer),
            // An asker that stops unanswered leaves here.
            (held) => take(runId, held.request.requestId),
          );
        }),
      // An answered question stops waiting before its asker wakes: nothing
      // lists or answers it twice.
      answer: (runId, requestId, decision) =>
        take(runId, requestId).pipe(
          Effect.flatMap((held) =>
            held === undefined
              ? Effect.succeed(false)
              : Deferred.succeed(held.answer, decision),
          ),
          Effect.uninterruptible,
        ),
    };
  });
