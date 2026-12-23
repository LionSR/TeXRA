// Third-party imports
import { it } from '@effect/vitest';
import { Cause, Context, Deferred, Effect, Exit, Stream } from 'effect';
import { describe, expect } from 'vitest';

// Local imports - package API under test
import { RunRegistry } from '@agent/runtime/runRegistry';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { observeSession } from '@shared/session/sessionViews';
import { runView } from '../../src/effect/runHandle';

// Local imports - session fixtures
import { Log, ROOT, tail } from '@test/shared/session/fanOutScenario';
import { runStart } from '@test/support/sessionRows';

describe('agent package sessions', () => {
  it.live(
    'fails both readers when the session view stops before the final commit',
    () =>
      Effect.gen(function* () {
        const failed = yield* Deferred.make<never, Error>();
        const log = new Log();
        const start = log.emit(ROOT, 1, { ...runStart(ROOT), parent: null });
        const activation = log.emit(ROOT, 2, { type: 'run.activate' });
        const { reader, applied, whileCurrent } = yield* observeSession(
          ({ aggregates }) =>
            Stream.concat(
              Stream.make([
                { _tag: 'subscriptions', set: aggregates },
                tail(start),
                tail(activation),
                { _tag: 'drained', cursor: activation.commit },
              ] as const),
              Stream.fromEffect(Effect.orDie(Deferred.await(failed))),
            ),
          () => false,
        );
        // Fail after activation while the result waits for the next commit.
        // cast: a record read waits for the listing containing the end.
        const session = Context.make(SessionLog, {
          facts: () => Effect.as(applied(activation.commit + 1), null),
        } as never).pipe(
          // cast: the run reads only the live view before the failure.
          Context.add(SessionViewAccess, { reader, whileCurrent } as never),
          // cast: the activation has left the registry.
          Context.add(RunRegistry, { get: () => undefined } as never),
        );
        const run = yield* runView(ROOT, activation.commit).pipe(
          Effect.provide(session),
        );
        const pull = yield* Stream.toPull(run.view);
        yield* pull;
        yield* Deferred.fail(failed, new Error('view failed'));

        const exits: Exit.Exit<unknown, unknown>[] = [
          yield* Effect.exit(pull),
          yield* Effect.exit(run.result),
        ];
        for (const exit of exits) {
          expect(
            Exit.isFailure(exit) && Cause.squash(exit.cause),
          ).toMatchObject({ message: 'view failed' });
        }
      }),
  );
});
