// Failure modes: concurrent calls claim the same thread; closing a rejected
// call frees a live claim; a finished claim prevents the next turn; a Codex
// launch whose binary lookup fails crashes instead of failing the call.

// Third-party imports
import { it } from '@effect/vitest';
import {
  Cache,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Scheduler,
  Scope,
} from 'effect';
import { assert, expect } from 'vitest';

// Local imports
import { PluginHold, ToolError } from '@texra-ai/worldline/plugins';
import {
  CodexThreads,
  threadClaimsLayer,
} from '@texra/tools/agentCli/agentCliSessionStores';
import { openCodexClient } from '@texra/tools/agentCli/codexImport';
import {
  CliBinaries,
  type findCliBinary,
} from '@texra/tools/agentCli/vendorPackages';
import { nodePlatformLayer } from '@test/support/fsTestUtils';

it.effect('keeps one claim until its turn closes it', () =>
  Effect.gen(function* () {
    const services = yield* Layer.build(threadClaimsLayer(CodexThreads)).pipe(
      // This boundary checks claims, without a plugin catalog to retain.
      Effect.provideService(PluginHold, () => Effect.void),
    );
    const claim = Context.get(services, CodexThreads);
    // Vary preceding work so the scheduler can yield during acquisition,
    // without inserting a yield into the implementation under test.
    for (let padding = 0; padding < 32; padding++) {
      const claims = yield* Effect.gen(function* () {
        const a = yield* Effect.forkScoped(
          Effect.gen(function* () {
            for (let i = 0; i < padding; i++) yield* Effect.sync(() => {});
            return yield* Effect.uninterruptible(claim('thread'));
          }),
        );
        const b = yield* Effect.forkScoped(
          Effect.uninterruptible(claim('thread')),
        );
        return [yield* Fiber.join(a), yield* Fiber.join(b)];
      }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 32));
      const held = claims.filter((value) => value !== undefined);
      yield* Effect.addFinalizer(() =>
        Effect.forEach(held, (scope) => Scope.close(scope, Exit.void)),
      );
      expect(held).toHaveLength(1);
      const [first] = held;
      assert(first !== undefined);
      expect(yield* claim('thread')).toBeUndefined();
      yield* Scope.close(first, Exit.void);
      const next = yield* claim('thread');
      assert(next !== undefined);
      yield* Scope.close(next, Exit.void);
    }
  }),
);

// The model reads the failed lookup as the call's error, as it reads Claude
// Code's, and the launch does not die.
it.effect('fails a Codex launch whose binary lookup failed', () =>
  Effect.gen(function* () {
    const binaries = yield* Cache.make<
      Parameters<typeof findCliBinary>[0],
      string | undefined
    >({
      capacity: 1,
      lookup: () => Effect.die(new Error('EACCES: permission denied')),
    });
    const failure = yield* openCodexClient().pipe(
      Effect.provideService(CliBinaries, binaries),
      Effect.provide(nodePlatformLayer),
      Effect.flip,
    );
    assert(failure instanceof ToolError);
    expect(failure.message).toBe(
      'Could not locate the Codex binary: EACCES: permission denied',
    );
  }),
);
