// A task the TeXRA service runs, attached from the chat (`/tasks`): its live
// view from the service's frames, and the three things the chat does to it —
// send a follow-up, answer a request, fetch an edit's preview. Nothing here
// writes the task's history: every action is a request the service lands.

import { Effect, type Scope, Stream } from 'effect';

import {
  type RuntimeCommand,
  Rejected,
  attentionOf,
  runViewOf,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { watchTask } from '@texra/controllers/server/serviceSession';
import type { TaskSummary } from '@texra/controllers/server/protocol';
import {
  requestOnService,
  type ServiceClient,
} from '@texra/controllers/server/client';
import { inConversation } from './sessionView';
import { requestErrorText } from '@ui/copy/requestErrors';
import type { OutcomeOf } from '@texra-ai/worldline';
import type { GlobalValues } from '@texra-ai/worldline/plugins';

/** One level of the attached task, as the view paints it. */
export interface AttachedTaskLevel {
  readonly run: RunView | undefined;
  readonly observed: boolean;
  /** The project's runs, for the run each request is on. */
  readonly runs: SessionView['runs'];
  /** The task's answerable requests, its agents' included, in commit order. */
  readonly requests: SessionView['requests'];
}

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
  task: TaskSummary,
  onReady: (actions: AttachedTaskActions) => void,
  onLevel: (level: AttachedTaskLevel) => void,
  onEnded: (reason: string) => void,
): Effect.Effect<void, never, GlobalValues> {
  return Effect.gen(function* () {
    const client = yield* connect();
    onReady({
      request: (request) =>
        requestOnService(client, task.workspace, request).pipe(
          Effect.mapError((error) =>
            error._tag === 'RpcClientError'
              ? error
              : new Rejected({ reason: requestErrorText(error) }),
          ),
        ),
    });
    yield* Stream.runForEach(
      Stream.zipLatest(
        watchTask(client, task),
        client['task.observed']({ workspace: task.workspace }),
      ),
      ([{ run, view }, ids]) =>
        Effect.sync(() => {
          onLevel({
            run,
            runs: view.runs,
            observed: ids.includes(task.runId),
            // An observed run takes its answers from the controlling window.
            requests: attentionOf(view).requests.filter(({ runId }) => {
              const asking = runViewOf(view, runId);
              return (
                asking &&
                inConversation(asking, task.runId) &&
                !ids.includes(runId)
              );
            }),
          });
        }),
    );
  }).pipe(
    Effect.scoped,
    Effect.catch((error) => Effect.sync(() => onEnded(error.message))),
  );
}
