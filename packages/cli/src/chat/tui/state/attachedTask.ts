// A task the TeXRA service runs, attached from the chat (`/tasks`): its live
// view from the service's frames, and the three things the chat does to it —
// send a follow-up, answer a request, fetch an edit's preview. Nothing here
// writes the task's history: every action is a request the service lands.

import { Effect, HashMap, type Scope, Stream, SubscriptionRef } from 'effect';

import {
  type RuntimeCommand,
  Rejected,
  inRunTree,
  runViewOf,
  type RunView,
  type SessionListing,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
import {
  followToolEditPreviews,
  type ToolEditPreviewRead,
} from '@texra/controllers/approval/ToolEditApprovalController';
import { watchTask } from '@texra/controllers/server/serviceSession';
import {
  requestOnService,
  type ServiceClient,
} from '@texra/controllers/server/client';
import { requestErrorText } from '@ui/copy/requestErrors';
import type { OutcomeOf, ProjectRun } from '@texra-ai/worldline';
import type { GlobalValues } from '@texra-ai/worldline/plugins';

/** One level of the attached task, as the view paints it. */
export interface AttachedTaskLevel {
  readonly run: RunView | undefined;
  readonly transcript: TranscriptView | undefined;
  /** The project's runs, for the run each request is on. */
  readonly runs: SessionListing['runs'];
  /** The task's answerable requests, its agents' included, in commit order. */
  readonly requests: SessionListing['requests'];
  /** The preview of each tool edit among them, by request id, once read. */
  readonly previews: ReadonlyMap<string, ToolEditPreviewRead>;
}

/** The task before the service has sent anything of it. */
export const UNREAD_TASK: AttachedTaskLevel = Object.freeze({
  run: undefined,
  transcript: undefined,
  runs: HashMap.empty(),
  requests: Object.freeze([]),
  previews: new Map(),
});

/** What the attached view does to the task, each a request to the service. */
export interface AttachedTaskActions {
  readonly request: <R extends RuntimeCommand>(
    request: R,
  ) => Effect.Effect<OutcomeOf<R['kind']>, Error>;
}

/** The service's client, through the chat's link. */
export type ConnectService = () => Effect.Effect<
  ServiceClient,
  Error,
  Scope.Scope | GlobalValues
>;

/**
 * Hold the service connection and follow `task`: `onReady` receives the
 * actions once connected, `onLevel` every change. Runs until interrupted;
 * a connection or watch that fails ends it, and `onEnded` receives why.
 */
export function followAttachedTask(
  connect: ConnectService,
  task: ProjectRun,
  onReady: (actions: AttachedTaskActions) => void,
  onLevel: (level: AttachedTaskLevel) => void,
  onEnded: (reason: string) => void,
): Effect.Effect<void, never, GlobalValues> {
  return Effect.gen(function* () {
    const client = yield* connect();
    let level = UNREAD_TASK;
    const publish = (change: Partial<AttachedTaskLevel>) => {
      level = { ...level, ...change };
      onLevel(level);
    };
    const actions: AttachedTaskActions = {
      request: (request) =>
        requestOnService(client, task.workspace, request).pipe(
          Effect.mapError((error) =>
            error._tag === 'RpcClientError'
              ? error
              : new Rejected({ reason: requestErrorText(error) }),
          ),
        ),
    };
    onReady(actions);
    const requests = yield* SubscriptionRef.make(level.requests);
    // A preview holds two whole documents, so it goes with its request.
    yield* followToolEditPreviews(
      {
        request: actions.request,
        view: { requests: SubscriptionRef.changes(requests) },
      },
      ({ requestId }, read) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            publish({ previews: new Map(level.previews).set(requestId, read) }),
          ),
          () =>
            Effect.sync(() => {
              const previews = new Map(level.previews);
              previews.delete(requestId);
              publish({ previews });
            }),
        ),
    ).pipe(Effect.forkScoped);
    yield* Stream.runForEach(
      watchTask(client, task),
      ({ run, listing, transcript }) => {
        const asked = listing.requests.filter(({ runId }) =>
          inRunTree(listing, runViewOf(listing, runId), task.runId),
        );
        publish({ run, transcript, runs: listing.runs, requests: asked });
        return SubscriptionRef.set(requests, asked);
      },
    );
  }).pipe(
    Effect.scoped,
    Effect.catch((error) => Effect.sync(() => onEnded(error.message))),
  );
}
