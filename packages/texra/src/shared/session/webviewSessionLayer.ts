/**
 * A session's view where its store is not: the webviews, the Electron
 * renderer, and a window or `texra run` reading the background service. The
 * caller hands `remoteSessionView` the read its transport answers (the
 * session channel's `session.frames`, the service's `task.watch`); the view
 * calls it again for every transcript set, from where it stands, and
 * interrupts the read it replaces.
 */
import { Context, Effect, Layer, type Scope } from 'effect';

// The browser entry, not the harness root: this runs in the webview, which
// must not evaluate the Node process composition.
import {
  RemoteSessionView,
  SessionInputs,
} from '@texra-ai/worldline/transcript';

/** The view of the session `key` over `read`, for the caller's scope. */
export const remoteSessionView = (
  key: string,
  read: Context.Service.Shape<typeof SessionInputs>['read'],
): Effect.Effect<
  Context.Service.Shape<typeof RemoteSessionView>,
  never,
  Scope.Scope
> =>
  Layer.build(
    RemoteSessionView.layer(key).pipe(
      Layer.provide(Layer.succeed(SessionInputs)({ read })),
    ),
  ).pipe(Effect.map((context) => Context.get(context, RemoteSessionView)));
