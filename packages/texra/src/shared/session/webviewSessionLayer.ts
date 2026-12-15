/**
 * A session's view where its store is not: the webviews, the Electron
 * renderer, and a window or `texra run` reading the background service. The
 * caller hands `remoteSessionView` the read its transport answers (the
 * session channel's `session.frames`, the service's `task.watch`); the view
 * calls it again for every transcript set, from where it stands, and
 * interrupts the read it replaces.
 */
import {
  runViewOf,
  type RunId,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { Context, Effect, HashMap, Layer, type Scope } from 'effect';

// The browser entry, not the harness root: this runs in the webview, which
// must not evaluate the Node process composition.
import {
  RemoteSessionView,
  SessionInputs,
} from '@texra-ai/worldline/transcript';

/** The view of a session over `read`, for the caller's scope. */
export const remoteSessionView = (
  read: Context.Service.Shape<typeof SessionInputs>['read'],
): Effect.Effect<
  Context.Service.Shape<typeof RemoteSessionView>,
  never,
  Scope.Scope
> =>
  Layer.build(
    RemoteSessionView.layer.pipe(
      Layer.provide(Layer.succeed(SessionInputs)({ read })),
    ),
  ).pipe(Effect.map((context) => Context.get(context, RemoteSessionView)));

/** Keep the live transcript, but leave commands and approval prompts with
 * the window or terminal that controls the conversation. */
export function clientView(
  view: SessionView,
  observed: readonly RunId[],
): SessionView {
  if (!observed.length) return view;
  const owners = new Set(observed);
  const runs = HashMap.mutate(view.runs, (runs) => {
    for (const id of owners) {
      const run = runViewOf(view, id);
      if (!run) continue;
      // These act on the local copy or its files without directing the task.
      const actions = run.actions.filter(
        (action) =>
          action === 'openRunStorage' ||
          action === 'export' ||
          action === 'copy',
      );
      HashMap.set(runs, id, { ...run, actions, takesFollowUps: false });
    }
  });
  return {
    ...view,
    runs,
    requests: view.requests.filter((request) => !owners.has(request.runId)),
  };
}
