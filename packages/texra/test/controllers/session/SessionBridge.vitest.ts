import { it } from '@effect/vitest';
import { Effect, Exit, Fiber, Latch, Option, Scope, Stream } from 'effect';
import { expect } from 'vitest';

import { SessionBridge } from '@texra/controllers/session/SessionBridge';
import { SessionGraph, TestSession } from '@test/support/testKernel';

const sidebar = { id: 'sidebar', send: () => {} };

const bridgeWithDelayedClose = Effect.gen(function* () {
  const closing = yield* Latch.make();
  const released = yield* Latch.make();
  const closed: string[] = [];
  const bridge = yield* SessionBridge.make({
    session: yield* TestSession.open(),
    host: Stream.empty,
    handleHostCommand: () => Effect.die('No host command expected'),
    onPortClosed: Effect.fnUntraced(function* (id) {
      closed.push(id);
      if (closed.length === 1) {
        yield* closing.open;
        yield* released.await;
      }
    }),
  });
  return { bridge, closing, released, closed };
});

it.effect('releases each sidebar port before publishing its replacement', () =>
  Effect.gen(function* () {
    const { bridge, closing, released, closed } = yield* bridgeWithDelayedClose;
    const first = yield* bridge.attach(sidebar);
    const second = yield* Effect.forkChild(bridge.attach(sidebar));
    yield* closing.await;
    const third = yield* Effect.forkChild(bridge.attach(sidebar), {
      startImmediately: true,
    });
    // A different surface can attach while the sidebar releases its recording.
    const editor = yield* bridge.attach({ ...sidebar, id: 'editor' });
    const overtook = third.pollUnsafe() !== undefined;
    yield* released.open;
    const replacement = yield* Fiber.join(second);
    const latest = yield* Fiber.join(third);
    yield* first.close;
    yield* replacement.close;
    yield* latest.close;
    yield* editor.close;
    expect(overtook).toBe(false);
    expect(closed).toEqual(['sidebar', 'sidebar', 'sidebar', 'editor']);
  }).pipe(Effect.scoped, Effect.provide(SessionGraph.hosted)),
);

it.effect(
  'drops a disposed view while an explicit close is still releasing the old port',
  () =>
    Effect.gen(function* () {
      const { bridge, closing, released, closed } =
        yield* bridgeWithDelayedClose;
      const first = yield* bridge.attach(sidebar);
      const close = yield* Effect.forkChild(first.close);
      yield* closing.await;
      const owner = yield* Scope.make();
      const disposed = yield* Effect.forkChild(
        bridge.attach({ ...sidebar, owner }),
        { startImmediately: true },
      );
      yield* Scope.close(owner, Exit.void);
      const latest = yield* Effect.forkChild(bridge.attach(sidebar), {
        startImmediately: true,
      });
      const overtook = latest.pollUnsafe() !== undefined;
      yield* released.open;
      yield* Fiber.join(close);
      const refused = yield* Fiber.await(disposed);
      const current = yield* Fiber.join(latest);
      yield* current.close;
      expect(overtook).toBe(false);
      expect(Exit.isFailure(refused)).toBe(true);
      expect(closed).toEqual(['sidebar', 'sidebar']);
    }).pipe(Effect.scoped, Effect.provide(SessionGraph.hosted)),
);

it.effect('refuses a waiting replacement once the bridge starts closing', () =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const sidebarClosing = yield* Latch.make();
    const sidebarReleased = yield* Latch.make();
    const editorClosing = yield* Latch.make();
    const editorReleased = yield* Latch.make();
    const bridge = yield* SessionBridge.make({
      session: yield* TestSession.open(),
      host: Stream.empty,
      handleHostCommand: () => Effect.die('No host command expected'),
      onPortClosed: (id) =>
        id === sidebar.id
          ? sidebarClosing.open.pipe(Effect.andThen(sidebarReleased.await))
          : editorClosing.open.pipe(Effect.andThen(editorReleased.await)),
    }).pipe(Effect.provideService(Scope.Scope, scope));

    yield* bridge.attach(sidebar);
    const replacement = yield* Effect.forkChild(bridge.attach(sidebar));
    yield* sidebarClosing.await;
    yield* bridge.attach({ ...sidebar, id: 'editor' });

    // The editor closes first and keeps the bridge from reaching the
    // replacement's scope while the old sidebar's close completes.
    const close = yield* Effect.forkChild(Scope.close(scope, Exit.void));
    yield* editorClosing.await;
    yield* sidebarReleased.open;
    const attached = yield* Fiber.await(replacement);
    yield* editorReleased.open;
    yield* Fiber.join(close);

    expect(Option.getOrUndefined(Exit.findErrorOption(attached))?._tag).toBe(
      'SessionBridgeClosedError',
    );
  }).pipe(Effect.scoped, Effect.provide(SessionGraph.hosted)),
);
