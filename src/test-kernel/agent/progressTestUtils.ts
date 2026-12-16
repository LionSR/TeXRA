import {
  Context,
  Effect,
  Schema,
  type Scope,
  Stream,
  SubscriptionRef,
} from 'effect';

// Local imports
import { defineTool } from '@texra-ai/worldline/plugins';
import {
  type DisplayRow,
  type PendingRequest,
  type RequestDecision,
  type RunId,
} from '@texra-ai/worldline/schemas';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  Approvals,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import {
  publishTestRunStart,
  publishTestRows,
} from '@test/support/sessionTestUtils';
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

type SessionEventReader = Context.Context<SessionLog>;

/**
 * Read the committed prefix using its drain coordinate, including private rows
 * that advance the cursor without appearing among the display rows. The upper
 * bound is the commit the log holds when the read runs; a store that fails
 * the read fails the test.
 */
const readSessionEvents = (
  session: SessionEventReader,
  fromCommit: number,
): Effect.Effect<DisplayRow[]> =>
  Effect.suspend(() => {
    const through = Context.get(session, SessionLog).now();
    if (through <= fromCommit) return Effect.succeed([]);
    return Effect.gen(function* () {
      const drained = yield* SubscriptionRef.make(fromCommit);
      return yield* Context.get(session, SessionLog)
        .tail(fromCommit, drained)
        .pipe(
          Stream.interruptWhen(
            SubscriptionRef.changes(drained).pipe(
              Stream.filter((cursor) => cursor >= through),
              Stream.runHead,
            ),
          ),
          Stream.runCollect,
        );
    }).pipe(Effect.orDie);
  });

/**
 * Read public events committed since this call. Each read captures its own
 * finite upper bound; the run id narrows to one stream's facts.
 */
export function recordSessionEvents(
  session: SessionEventReader,
  filter: { readonly aggregateId?: string } = {},
): { readonly read: Effect.Effect<DisplayRow[]> } {
  const start = Context.get(session, SessionLog).now();
  return {
    read: Effect.map(readSessionEvents(session, start), (events) =>
      filter.aggregateId === undefined
        ? events
        : events.filter((event) => event.aggregateId === filter.aggregateId),
    ),
  };
}

/**
 * A host that records what the runtime presents to it. The port answers
 * nothing: a request a run opens waits in the session's approvals, listed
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
  Effect.suspend(() =>
    Context.get(session, Approvals).answer(
      request.runId,
      request.requestId,
      decision,
    )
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
    // The requests the last view listed: one listed again after it left
    // (a call asking again under the same id) is asked again.
    let listed = new Set<string>();
    return Stream.runForEach(
      Context.get(session, SessionViewAccess).listings,
      (view) =>
        Effect.forEach(
          view.requests.filter((request) => {
            const key = `${request.runId}\0${request.requestId}`;
            return !listed.has(key);
          }),
          (request) => {
            opened.push(request);
            const decision = decide(request);
            return decision === null
              ? Effect.void
              : decideRequest(session, request, decision);
          },
          { discard: true },
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              listed = new Set(
                view.requests.map(
                  (request) => `${request.runId}\0${request.requestId}`,
                ),
              );
            }),
          ),
        ),
    ).pipe(
      Effect.forkScoped({ startImmediately: true }),
      Effect.as({ opened }),
    );
  });

/** Publish the run's existence fact when the view has yet to hold it. */
async function ensureRunStart(
  session: Context.Context<SessionServices>,
  runId: RunId,
): Promise<void> {
  // A start already queued has yet to reach the view, and a second one is
  // refused by the substrate.
  await Effect.runPromise(Context.get(session, SessionLog).drained);
  if (Context.get(session, SessionViewAccess).run(runId) !== undefined) return;
  await Effect.runPromise(publishTestRunStart(session, runId));
}

/** Fold a run to its running phase from the activation row that carries it. */
export async function seedActiveRun(
  session: Context.Context<SessionServices>,
  runId: RunId,
): Promise<void> {
  await ensureRunStart(session, runId);
  await Effect.runPromise(
    publishTestRows(session, [{ type: 'run.activate', aggregateId: runId }]),
  );
}

/** A tool whose calls the run's command grant answers, as the shell's do;
 *  its body only reports that it ran. */
export const commandTool = defineTool({
  name: 'command',
  description: 'Run a command.',
  schema: Schema.Struct({ command: Schema.String }),
  command: { text: ({ command }) => command, grant: 'bash' },
  execute: ({ command }) => Effect.succeed(`ran ${command}`),
});
