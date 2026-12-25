import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { expect } from 'vitest';

import { ResourcesTool } from '@builtins/ResourcesTool';
import { PlanQuotas } from '@model/planQuotas';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'resources tool',
  (it) => {
    // A plan whose replies state its quota keeps the last reply's windows. One
    // that has reset since says nothing of the window that followed, and read
    // as current it tells an agent that a fresh plan is used up.
    it.effect('states no quota window that has reset since it was read', () =>
      Effect.gen(function* () {
        const quotas = yield* PlanQuotas;
        const read = (resetAt: readonly number[]) =>
          callTool(ResourcesTool, {}).pipe(
            Effect.provideService(PlanQuotas, {
              ...quotas,
              read: (plan) =>
                Effect.succeed({
                  plan,
                  at: 1000,
                  windows: resetAt.map((at) => ({
                    name: `window-${at}`,
                    percentUsed: 100,
                    resetAt: at,
                  })),
                }),
            }),
            Effect.provide(nativeToolTestLayer()),
          );

        const some = JSON.stringify(yield* read([2000, 4102488000000]));
        expect(some).toContain('window-4102488000000');
        expect(some).not.toContain('window-2000');

        const none = JSON.stringify(yield* read([2000]));
        expect(none).not.toContain('window-2000');
        expect(none).toContain('has reset since it was read');
      }),
    );
  },
);
