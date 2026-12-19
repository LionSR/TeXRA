import { setTimeout as delay } from 'node:timers/promises';

import { layer } from '@effect/vitest';
import { Effect, Fiber, Context, Result } from 'effect';
import { TestClock } from 'effect/testing';
import { assert, expect } from 'vitest';

import { storedDraft } from '@agent/runtime/providerMessages';
import { HistoryQuery } from '@agent/runtime/historyQuery/HistoryQuery';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import { toolUseTurn } from '@test/support/sessionRows';
import {
  publishTestRows,
  publishTestRunStart,
} from '@test/support/sessionTestUtils';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';

/**
 * The history query store, over a real session. Failure modes, written
 * before the store:
 *
 * 1. A vocabulary change leaves a view that no longer compiles.
 * 2. A resumed run shows its previous lifecycle's outcome.
 * 3. A runaway statement holds the store instead of stopping at its
 *    deadline, or the store stays dead after it.
 * 4. A run history row, a private record, or the session database's own tables
 *    are reachable from a query.
 * 5. A statement writes to the store or runs a second statement.
 * 6. `runs` comes from a view that lags the rows committed before the
 *    query.
 * 7. A new run under a removed id inherits the old run's calls.
 */

const withSession = <A, E>(
  body: (session: Context.Context<SessionServices>) => Effect.Effect<A, E>,
) => Effect.scoped(Effect.flatMap(isolatedTestSession(), body));

const query = (
  session: Context.Context<SessionServices>,
  sql: string,
  params: string[] = [],
) =>
  Effect.gen(function* () {
    yield* Context.get(session, SessionLog).drained;
    return yield* Context.get(session, HistoryQuery).query(sql, params);
  });

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'HistoryQuery',
  (it) => {
    it.effect(
      'stops a runaway statement at its deadline and serves the next query',
      () =>
        withSession((session) =>
          Effect.gen(function* () {
            yield* publishTestRunStart(session);
            // The store is open and fed, so the runaway's only wait is its
            // deadline, which the test clock steps through.
            yield* query(session, 'SELECT count(*) FROM runs');
            const runaway = yield* Effect.gen(function* () {
              const stopped = yield* query(
                session,
                'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n',
              ).pipe(Effect.flip, Effect.forkChild);
              const stepping = yield* TestClock.adjust('1 second').pipe(
                Effect.andThen(Effect.promise(() => delay(20))),
                Effect.forever,
                Effect.forkChild,
              );
              const refused = yield* Fiber.join(stopped);
              yield* Fiber.interrupt(stepping);
              return refused;
            }).pipe(Effect.provide(TestClock.layer()));
            expect(runaway).toMatchObject({
              _tag: 'HistoryQueryRefused',
              reason: 'timeout',
            });
            const next = yield* query(session, 'SELECT count(*) FROM runs');
            expect(next.rows).toEqual([[1]]);
          }),
        ),
    );

    it.effect('refuses a write and a second statement', () =>
      withSession((session) =>
        Effect.gen(function* () {
          yield* publishTestRunStart(session);
          const write = yield* query(
            session,
            'WITH gone AS (SELECT 1) DELETE FROM tool_calls',
          ).pipe(Effect.flip);
          expect(write).toMatchObject({ reason: 'rejected' });
          const pragma = yield* query(session, 'PRAGMA query_only = OFF').pipe(
            Effect.flip,
          );
          expect(pragma).toMatchObject({ reason: 'not-a-read' });
          // SQLite applies this pragma when the statement is prepared, so an
          // EXPLAIN of it would turn the store writable.
          const explained = yield* query(
            session,
            'EXPLAIN PRAGMA query_only = OFF',
          ).pipe(Effect.flip);
          expect(explained).toMatchObject({ reason: 'not-a-read' });
          const two = yield* query(session, "SELECT 1; SELECT ';' -- ;").pipe(
            Effect.flip,
          );
          expect(two).toMatchObject({ reason: 'not-a-read' });
          const kept = yield* query(session, 'SELECT count(*) FROM runs');
          expect(kept.rows).toEqual([[1]]);
        }),
      ),
    );

    it.effect('fills runs from a view that reached the committed rows', () =>
      withSession((session) =>
        Effect.gen(function* () {
          const log = Context.get(session, SessionLog);
          yield* log.drained;
          const view = Context.get(session, SessionViewAccess);
          const before = view.reader.current();
          const id = yield* publishTestRunStart(session);
          const child = yield* publishTestRunStart(session, undefined, {
            parent: id,
          });
          yield* publishTestRows(session, [
            Result.getOrThrow(storedDraft(toolUseTurn(child).response)),
          ]);
          // A synchronous snapshot can lag a commit. Keep the real
          // session's wait for the latest committed view.
          const lagging = {
            ...view,
            reader: { ...view.reader, current: () => before },
          };
          const history = yield* HistoryQuery.make.pipe(
            Effect.provideService(SessionLog, log),
            Effect.provideService(SessionViewAccess, lagging),
          );
          const counts = history.query(
            `SELECT (SELECT count(*) FROM runs), (SELECT count(*) FROM run_tree),
                    (SELECT count(*) FROM model_calls), (SELECT count(*) FROM tool_calls)`,
            [],
          );
          expect((yield* counts).rows).toEqual([[2, 1, 1, 2]]);
          // Reuse the child's id as a root before the next query sees the deletion.
          const parent = view.run(id);
          assert.isDefined(parent);
          yield* Context.get(session, RunRegistry).remove(parent);
          // The deletion answers once its rows are collected, so the
          // identifier is reusable at once.
          expect(yield* log.rows(id, ['run.start'])).toEqual([]);
          yield* publishTestRunStart(session, child);
          expect((yield* counts).rows).toEqual([[1, 0, 0, 0]]);
        }).pipe(Effect.scoped, Effect.provide(nodeSpawnerLayer)),
      ),
    );
  },
);
