// Third-party imports
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import { it } from '@effect/vitest';
import {
  Context,
  Effect,
  Fiber,
  Latch,
  Layer,
  Option,
  SubscriptionRef,
} from 'effect';
import { describe, expect, vi } from 'vitest';

import {
  type PluginToolServices,
  ToolRegistry,
  type Plugin,
  type ITool,
  ToolCatalog,
} from '@texra-ai/worldline/plugins';
import { ToolAvailability } from '@texra-ai/worldline/host';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import { toolTable } from '@tools/toolTable';

/** What a plugin's probe runs on. */
const probeServices = Layer.merge(nodeSpawnerLayer, NodeFileSystem.layer);

/** Tools under `names`, which the availability service only lists. */
const named = (
  ...names: string[]
): readonly ITool<Error, PluginToolServices>[] =>
  names.map((name) => ({
    definition: { name, description: name, parameters: {} },
    call: vi.fn(),
  }));

/** The process's availability service over `plugins`, as a composition root
 *  builds it. By default no plugin layer is up: each probe runs on the
 *  process services. */
const availabilityService = (
  plugins: readonly Plugin[],
  processServices: (typeof ToolCatalog.Service)['processServices'] = () =>
    Effect.succeed(Option.none()),
) =>
  Effect.map(
    Layer.build(
      ToolAvailability.layer.pipe(
        Layer.provide(
          Layer.merge(
            Layer.succeed(ToolRegistry)(toolTable(plugins)),
            Layer.mock(ToolCatalog, { processServices }),
          ),
        ),
      ),
    ),
    (context) => Context.get(context, ToolAvailability),
  );

describe('tool availability service', () => {
  it.effect('probes an open workspace again for every ask during a round', () =>
    Effect.gen(function* () {
      let rounds = 0;
      const gate = yield* Latch.make();
      const availability = yield* availabilityService([
        {
          id: 'slow',
          tools: named('slow'),
          availability: Effect.suspend(() => {
            rounds += 1;
            return Effect.as(gate.await, { available: true });
          }),
        },
      ]);
      const round = (n: number) =>
        Effect.yieldNow.pipe(Effect.repeat({ until: () => rounds >= n }));
      // Two sessions on one folder share its first round.
      yield* availability.hold('/a');
      yield* availability.hold('/a');
      yield* round(1);
      const asked = yield* Effect.forkChild(
        Effect.all([availability.refresh('/a'), availability.refresh('/a')], {
          concurrency: 'unbounded',
        }),
        { startImmediately: true },
      );
      yield* gate.open;
      const [first, second] = yield* Fiber.join(asked);
      expect(rounds).toBe(2);
      expect(first).toBe(second);
      expect((yield* SubscriptionRef.get(availability.results)).get('/a')).toBe(
        first,
      );
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect(
    'reports a plugin whose layer failed to start as unknown, and probes the others',
    () =>
      Effect.gen(function* () {
        const available = (id: string): Plugin => ({
          id,
          tools: named(id),
          availability: Effect.succeed({ available: true }),
        });
        const availability = yield* availabilityService(
          [available('first'), available('broken'), available('last')],
          (id) =>
            id === 'broken'
              ? Effect.die(new Error('the layer failed to start'))
              : Effect.succeed(Option.none()),
        );

        const results = yield* availability.refresh(undefined);

        expect(results.map(({ id, status }) => [id, status])).toEqual([
          ['first', 'available'],
          ['broken', 'unknown'],
          ['last', 'available'],
        ]);
      }).pipe(Effect.provide(probeServices)),
  );
});
