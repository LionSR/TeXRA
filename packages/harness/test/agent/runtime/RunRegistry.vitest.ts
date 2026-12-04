// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Deferred, Effect, Fiber, Layer, Schema } from 'effect';
import { expect } from 'vitest';

// Local imports
import { AgentConfigSchema, generateRunId } from '@texra-ai/worldline/schemas';
import {
  RunRegistry,
  SessionRunRegistry,
  type RunRegistryInit,
} from '@agent/runtime/runRegistry';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { registrationRows } from '@agent/storage/runLifecycle';
import { SessionRoots } from '@platform/rootedFs';
import { SessionLog } from '@shared/session/runHistory';
import {
  startAwaited,
  testRunFork,
  testRunInSession,
} from '@test/support/runHandleFixtures';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';

/** The file's default session: the block's session over the process roots. */
const CONFIG = Schema.decodeUnknownSync(AgentConfigSchema)({
  label: 'chat',
  model: 'deepseek/deepseek-v4-flash',
  instruction: 'Check the proof.',
});

/**
 * A registry of its own over the default session, whose runs start on
 * `fork`: its close (`interruptAll`) is the test's, not the session's. Its stops
 * commit on the session; the process services are the caller's.
 */
function createRegistry(
  session: Context.Context<SessionServices>,
  fork: RunRegistryInit['fork'],
): SessionRunRegistry {
  return new SessionRunRegistry({
    log: Context.get(session, SessionLog),
    runsHere: () => {},
    inSession: (effect) => testRunInSession(Effect.provide(effect, session)),
    // A launch's environment reads the session's roots.
    fork: (runId, effect) =>
      fork(
        runId,
        Effect.provideService(
          effect,
          SessionRoots,
          Context.get(session, SessionRoots),
        ),
      ),
    background: () => {},
    wake: () => {},
    wakeTimer: () => {},
    endWakeTimer: () => {},
  });
}

// The default session lives for the file; each case runs over a fresh host.
// Live clock: a stop's rows and the registry's forks run on real event-loop
// turns, as on the process runtime.
layer(Layer.provideMerge(TestSession.layer(), SessionGraph.hosted), {
  excludeTestServices: true,
})('runRegistry', (it) => {
  it.layer(FakeHost.layer({ workspaceRoot: '/workspace' }), {
    buildPerTest: true,
  })((it) => {
    it.effect(
      "keeps shutdown draining after the run's terminal until run cleanup releases its lane",
      () =>
        Effect.gen(function* () {
          const registry = createRegistry(
            yield* testSessionHandle,
            yield* testRunFork,
          );
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => registry.dispose()),
          );
          const runId = generateRunId();
          const ended = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const drained = yield* Deferred.make<void>();
          const generation = yield* Effect.forkChild(
            startAwaited(
              registry,
              runId,
              Effect.void.pipe(
                Effect.ensuring(
                  Deferred.succeed(ended, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                  ),
                ),
              ),
            ),
          );
          yield* Deferred.await(ended);
          registry.interruptAll();
          expect(registry.get(runId)).toBeDefined();
          const drain = yield* Effect.forkChild(
            registry
              .awaitDrained()
              .pipe(Effect.andThen(Deferred.succeed(drained, undefined))),
            { startImmediately: true },
          );
          yield* Effect.yieldNow;
          expect(yield* Deferred.isDone(drained)).toBe(false);
          yield* Deferred.succeed(release, undefined);
          // The close stopped the generation: it ends interrupted.
          yield* Fiber.await(generation);
          yield* Fiber.join(drain);
          expect(registry.get(runId)).toBeUndefined();
        }),
    );

    it.effect(
      'stops the children of a run that is stopped while it opens',
      () =>
        Effect.gen(function* () {
          const session = yield* testSessionHandle;
          const runs = Context.get(session, RunRegistry);
          // A parent with rows and a background child running under it, as
          // when a child's delivery resumes a parent that had ended.
          const parentId = yield* publishTestRunStart(session);
          const childId = yield* publishTestRunStart(session, undefined, {
            parent: parentId,
          });
          const child = yield* Effect.forkChild(
            startAwaited(runs, childId, Effect.never),
            { startImmediately: true },
          );
          const opened = yield* Deferred.make<void>();
          const parent = yield* Effect.forkChild(
            runs.start(parentId, {
              open: Deferred.await(opened),
              run: () => Effect.never,
              end: (_, exit) => exit,
            }),
            { startImmediately: true },
          );
          expect(yield* runs.stop(parentId, 'user')).toBe(true);
          yield* Deferred.succeed(opened, undefined);
          yield* Fiber.await(parent);
          yield* runs.awaitDrained(childId).pipe(
            Effect.timeoutOrElse({
              duration: '2 seconds',
              orElse: () => Effect.die(new Error('The child was not stopped')),
            }),
          );
          yield* Fiber.await(child);
        }),
    );

    it.effect(
      "refuses a child under a stopped parent from the stop's row on (issue #12442)",
      () =>
        Effect.gen(function* () {
          const session = yield* testSessionHandle;
          const runs = Context.get(session, RunRegistry);
          const rootRunId = yield* publishTestRunStart(session);
          const root = yield* Effect.forkChild(
            startAwaited(runs, rootRunId, Effect.never),
            { startImmediately: true },
          );
          // The stop's `run.stop` row stands on the parent before any end
          // of it: a child registering from then on reads the stop, whether
          // or not the parent's end has followed it (here it never does).
          expect(yield* runs.stop(rootRunId, 'user')).toBe(true);
          yield* Fiber.await(root);
          const refusal = yield* Effect.flip(
            registrationRows(generateRunId(), CONFIG, {
              identity: { kind: 'agent', agent: 'chat' },
              takesFollowUps: false,
              parent: { id: rootRunId, call: null },
            }).pipe(Effect.provide(session)),
          );
          expect(refusal.message).toMatch(/that run was stopped/);
        }),
    );
  });
});
