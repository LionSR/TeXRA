import { Context, Effect, type Scope } from 'effect';

// Local imports
import { followPendingRequests } from '@texra-ai/worldline/host';
import {
  type PendingRequest,
  type RequestDecision,
  type RunId,
} from '@texra-ai/worldline/schemas';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { Questions, SessionViewAccess } from '@shared/session/runHistory';
import type { HostInteractions } from '@texra-ai/worldline';

/**
 * Loosely-typed recording of host emissions. The recording host flattens the
 * presentation port's typed calls into the same stream as plain `emit` calls,
 * using its own names, so the event vocabulary is a plain string.
 */
type RecordedProgressEvent = {
  event: string;
  payload: unknown;
};

/**
 * A host that records what the runtime presents to it. The port answers
 * nothing: a question a run asks waits in the session's `Questions`, listed
 * in the session view, so a test that must answer one uses
 * {@link decideRequest} or {@link autoDecideRequests}.
 */
export function createRecordingHost(): {
  events: RecordedProgressEvent[];
  interactions: HostInteractions;
} {
  const events: RecordedProgressEvent[] = [];
  const interactions: HostInteractions = {
    emit: (event, payload) => {
      events.push({ event, payload });
    },
  };
  return { events, interactions };
}

/**
 * Answer one waiting request as a surface's `request.decide` does: the
 * decision goes to the call that waits on it. A request that does not wait
 * here fails the test.
 */
export const decideRequest = (
  session: Context.Context<SessionServices>,
  request: { readonly runId: RunId; readonly requestId: string },
  decision: RequestDecision,
): Effect.Effect<void> =>
  Effect.flatMap(
    Context.get(session, Questions).answer(
      request.runId,
      request.requestId,
      decision,
    ),
    (answered) =>
      answered
        ? Effect.void
        : Effect.die(
            new Error(
              `No request ${request.requestId} of run ${request.runId} waits here.`,
            ),
          ),
  );

/**
 * Answer every request the session's view lists from this call on, once
 * each, until the calling scope closes. `decide` sees the pending request
 * and returns the decision, or null to leave it waiting — which is how a
 * test exercises a run blocked on an unanswered request. `opened` lists
 * every request the view listed meanwhile.
 */
export const autoDecideRequests = (
  session: Context.Context<SessionServices>,
  decide: (request: PendingRequest) => RequestDecision | null,
): Effect.Effect<{ readonly opened: PendingRequest[] }, never, Scope.Scope> =>
  Effect.suspend(() => {
    const opened: PendingRequest[] = [];
    return followPendingRequests(
      Context.get(session, SessionViewAccess).reader,
      (request) => {
        opened.push(request);
        const decision = decide(request);
        return decision === null
          ? undefined
          : decideRequest(session, request, decision);
      },
    ).pipe(
      Effect.scoped,
      Effect.forkScoped({ startImmediately: true }),
      Effect.as({ opened }),
    );
  });
