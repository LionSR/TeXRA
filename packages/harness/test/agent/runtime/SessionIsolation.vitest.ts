// Node imports
import { mkdirSync, writeFileSync } from 'node:fs';

// Third-party imports
import { layer } from '@effect/vitest';
import { Clock, Context, Deferred, Effect, Layer, Schema } from 'effect';

import { expect } from 'vitest';
import { Sessions } from '@texra-ai/worldline';
import { nodePlatformServices } from '@texra-ai/worldline/node';
import { SESSION_CLOSE_DEADLINE_MS } from '@texra-ai/worldline/plugins';
import { RUN_OUTCOME, RunIdSchema } from '@texra-ai/worldline/schemas';
import { endRunRows } from '@agent/storage/runLifecycle';

import { openedRun, RunRegistry } from '@agent/runtime/runRegistry';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';
import { SessionLog } from '@shared/session/runHistory';
import { createFakeWorkspaceRoots } from '@test/support/FakePlatform';
import { startAwaited } from '@test/support/runHandleFixtures';
import {
  publishTestRunStart,
  publishTestRows,
} from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'session isolation',
  (it) => {
    it.effect(
      'keeps one launch environment across opening and execution without changing the caller',
      () =>
        Effect.gen(function* () {
          // Failure modes: an edit during opening changes the executing
          // run's environment; the caller inherits a run's variables.
          const host = yield* FakeHost;
          const workspace = host.path('launch-environment');
          const file = `${workspace}/.env`;
          yield* Effect.sync(() => {
            mkdirSync(workspace, { recursive: true });
            writeFileSync(file, 'TEXRA_TEST_LAUNCH_VALUE=opening\n');
          });
          const roots = createFakeWorkspaceRoots({
            workspaceRoot: workspace,
            storagePath: host.path('storage/launch-environment'),
          });
          const session = yield* Effect.flatMap(
            TestSession.open(roots),
            sessionHandleOf,
          );
          const runs = Context.get(session, RunRegistry);
          const runId = yield* publishTestRunStart(session);
          const observed = yield* Deferred.make<string | undefined>();
          const opened = yield* runs.start(
            runId,
            Effect.gen(function* () {
              const environment = yield* ProjectEnvironment;
              yield* Effect.sync(() =>
                writeFileSync(file, 'TEXRA_TEST_LAUNCH_VALUE=changed\n'),
              );
              return openedRun(
                environment.TEXRA_TEST_LAUNCH_VALUE,
                Effect.gen(function* () {
                  const environment = yield* ProjectEnvironment;
                  yield* Deferred.succeed(
                    observed,
                    environment.TEXRA_TEST_LAUNCH_VALUE,
                  );
                  return yield* Effect.never;
                }).pipe(
                  Effect.onInterrupt(() =>
                    endRunRows(runId, () => ({
                      outcome: RUN_OUTCOME.CANCELLED,
                    })).pipe(Effect.orDie, Effect.provide(session)),
                  ),
                ),
                (exit) => exit,
              );
            }),
          );
          const executing = yield* Deferred.await(observed);
          const caller = yield* ProjectEnvironment;
          expect(yield* runs.stop(runId, 'user')).toBe(true);
          yield* runs.awaitDrained(runId);
          expect(opened).toBe('opening');
          expect(executing).toBe('opening');
          expect(caller.TEXRA_TEST_LAUNCH_VALUE).toBeUndefined();
        }),
    );

    it.effect(
      'the host-exit drain settles each session under its own root, outside any scope',
      () =>
        Effect.gen(function* () {
          // Persistent stores, so each root's rows outlive its session's close
          // and are read back from the root they landed in.
          const host = yield* FakeHost;
          const rootsA = createFakeWorkspaceRoots({
            workspaceRoot: host.path('papers/a'),
            storagePath: host.path('storage/a'),
          });
          const rootsB = createFakeWorkspaceRoots({
            workspaceRoot: host.path('papers/b'),
            storagePath: host.path('storage/b'),
          });
          const sessions = yield* Sessions;
          const sessionA = yield* Effect.flatMap(
            TestSession.open(rootsA, { persistent: true }),
            sessionHandleOf,
          );
          const sessionB = yield* Effect.flatMap(
            TestSession.open(rootsB, { persistent: true }),
            sessionHandleOf,
          );
          const live = [
            [sessionA, Schema.decodeUnknownSync(RunIdSchema)('a0da01')],
            [sessionB, Schema.decodeUnknownSync(RunIdSchema)('b0db01')],
          ] as const;
          for (const [session, runId] of live) {
            yield* publishTestRunStart(session, runId);
            yield* publishTestRows(session, [
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                message: 'Running',
              },
            ]);
            // A live run whose stop ends it, as its lifecycle's terminal does.
            const running = yield* Deferred.make<void>();
            yield* Effect.forkDetach(
              startAwaited(
                Context.get(session, RunRegistry),
                runId,
                Deferred.succeed(running, undefined).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() =>
                    endRunRows(runId, () => ({
                      outcome: RUN_OUTCOME.CANCELLED,
                    })).pipe(Effect.orDie, Effect.provide(session)),
                  ),
                ),
              ),
            );
            yield* Deferred.await(running);
          }
          yield* Effect.all([sessions.close(rootsA), sessions.close(rootsB)], {
            concurrency: 'unbounded',
          });
          // Each run's end landed in its own root's store, and only there.
          for (const [roots, own, other] of [
            [rootsA, 'a0da01', 'b0db01'],
            [rootsB, 'b0db01', 'a0da01'],
          ] as const) {
            const opened = yield* TestSession.open(roots, { persistent: true });
            // An opened session's view already shows the stored runs.
            expect(opened.view.current().listing.order).toEqual([own]);
            const reopened = yield* sessionHandleOf(opened);
            const ends = (runId: string) =>
              Context.get(reopened, SessionLog).rows(
                Schema.decodeUnknownSync(RunIdSchema)(runId),
                ['run.end'],
              );
            expect(yield* ends(own)).toMatchObject([
              { outcome: RUN_OUTCOME.CANCELLED },
            ]);
            expect(yield* ends(other)).toEqual([]);
            yield* sessions.close(roots);
          }
        }),
    );
  },
);

/** How long a machine takes to reach, and how long a stopped run takes to
 *  unwind: each alone fits the close budget, the two in turn do not. */
const SLOW = '3500 millis';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'process close',
  (it) => {
    it.effect(
      'closes every session under one budget, a session still opening included',
      () =>
        Effect.gen(function* () {
          // Failure mode: the wait for a session still opening and the wait
          // for a stopped run to end run one after the other, so a shutdown
          // takes two budgets.
          const host = yield* FakeHost;
          const sessions = yield* Sessions;
          const session = yield* Effect.flatMap(
            TestSession.open(
              createFakeWorkspaceRoots({
                workspaceRoot: host.path('papers/ready'),
                storagePath: host.path('storage/ready'),
              }),
            ),
            sessionHandleOf,
          );
          const runId = yield* publishTestRunStart(session);
          const running = yield* Deferred.make<void>();
          yield* Effect.forkDetach(
            startAwaited(
              Context.get(session, RunRegistry),
              runId,
              Deferred.succeed(running, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() => Effect.sleep(SLOW)),
              ),
            ),
          );
          yield* Deferred.await(running);
          // A project on a machine that takes a while to reach: its session
          // is still opening when the process closes.
          const reaching = yield* Deferred.make<void>();
          yield* Effect.forkDetach(
            sessions.open({
              ...createFakeWorkspaceRoots({
                workspaceRoot: host.path('papers/remote'),
                storagePath: host.path('storage/remote'),
              }),
              machine: {
                id: 'slow-machine',
                services: Layer.unwrap(
                  Deferred.succeed(reaching, undefined).pipe(
                    Effect.andThen(Effect.sleep(SLOW)),
                    Effect.as(nodePlatformServices),
                  ),
                ),
              },
            }),
          );
          yield* Deferred.await(reaching);
          const started = yield* Clock.currentTimeMillis;
          yield* sessions.closeAll;
          expect((yield* Clock.currentTimeMillis) - started).toBeLessThan(
            SESSION_CLOSE_DEADLINE_MS,
          );
        }),
      { timeout: 20_000 },
    );
  },
);
