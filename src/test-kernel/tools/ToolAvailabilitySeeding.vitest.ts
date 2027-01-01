// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { expect } from 'vitest';

import { FakeHost, hostAppState } from '@test/support/testKernel';
import { TEXRA_APP } from '@test/support/texraApp';
import { AppState, Settings } from '@texra-ai/worldline/plugins';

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

          yield* seedDisabledToolDefaults(appState, TEXRA_APP.plugins());

          expect(yield* appState.get(DISABLED_TOOLS_KEY.key)).toEqual([]);
        }),
    );
  },
);
