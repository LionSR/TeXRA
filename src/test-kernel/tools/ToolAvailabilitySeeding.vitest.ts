// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Fiber, Layer } from 'effect';
import { assert, expect } from 'vitest';

// Local imports
import { scriptedSpawnerLayer } from '@test/support/childProcessTestLayer';
import { FakeHost, hostAppState, SessionGraph } from '@test/support/testKernel';
import { AppState, Settings } from '@texra-ai/worldline/plugins';
import { wolfram } from '@texra/tools/wolframPlugin';
import { texraPlugins } from '@texra/tools/registry';
import { seedDisabledToolDefaults } from '@tools/toolAvailability';
import { DISABLED_TOOLS_KEY } from '@shared/state/disabledTools';

layer(Layer.provideMerge(hostAppState, FakeHost.layer()))(
  'seedDisabledToolDefaults',
  (it) => {
    // An empty list is the person's choice (every tool enabled); reseeding it
    // would silently switch their tools back off on the next start.
    it.effect(
      'does not seed for an already-seeded DISABLED_TOOLS list, even an empty one',
      () =>
        Effect.gen(function* () {
          const appState = yield* AppState;
          yield* Settings.setState(appState, DISABLED_TOOLS_KEY, []);

          yield* seedDisabledToolDefaults(
            appState,
            texraPlugins({ name: 'vscode' }),
          );

          expect(yield* appState.get(DISABLED_TOOLS_KEY.key)).toEqual([]);
        }),
    );
  },
);

/**
 * A dashboard refresh forks the version probes; an interrupted refresh must
 * stop the `<tool> --version` process it spawned, not leave it running.
 */
layer(SessionGraph.hosted)('external tool availability probes', (it) => {
  it.effect('an interrupted version probe stops the process it spawned', () =>
    Effect.gen(function* () {
      const spawned = Promise.withResolvers<void>();
      const spawner = scriptedSpawnerLayer(() => {
        spawned.resolve();
        return 'hang';
      });
      const { availability } = wolfram;
      assert.exists(availability);
      const fiber = yield* Effect.forkChild(
        availability.pipe(Effect.provide(spawner.layer)),
      );

      yield* Effect.promise(() => spawned.promise);
      yield* Fiber.interrupt(fiber);

      expect(spawner.killed).toEqual(spawner.calls);
    }),
  );
});
