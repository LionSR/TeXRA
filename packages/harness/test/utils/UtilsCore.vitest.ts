// Node imports
import path from 'node:path';

// Third-party imports
import { Effect, Fiber, FileSystem, Scheduler } from 'effect';
import { describe, expect, it } from '@effect/vitest';

// Local imports - harness
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { nodeFileServices } from '@utils/files/fsDurability';

describe('withPerKeyLane', () => {
  it('frees the lane when its claimant is interrupted at any step', async () => {
    // A small budget makes the fiber yield every few steps, so one of the
    // paddings puts the yield between the claim and its release.
    for (let padding = 0; padding < 20; padding++) {
      const lanes = new Map<string, PerKeyLane>();
      const fiber = Effect.runFork(
        Effect.gen(function* () {
          for (let step = 0; step < padding; step++)
            yield* Effect.sync(() => {});
          yield* withPerKeyLane(lanes, 'key')(Effect.void);
        }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 8)),
      );
      await Effect.runPromise(Fiber.interrupt(fiber));
      expect(lanes.size, `padding ${padding}`).toBe(0);
    }
  });
});

describe('nodeFileServices', () => {
  it.live('finishes a write its fiber is interrupted in', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const target = path.join(
        yield* fs.makeTempDirectoryScoped({ prefix: 'texra-write-' }),
        'file.txt',
      );
      yield* fs.writeFileString(target, 'before');
      const write = yield* Effect.forkChild(
        fs.writeFileString(target, 'after'),
        { startImmediately: true },
      );
      yield* Fiber.interrupt(write);
      expect(yield* fs.readFileString(target)).toBe('after');
    }).pipe(Effect.provide(nodeFileServices)),
  );
});
