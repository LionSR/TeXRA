import { setTimeout as delay } from 'node:timers/promises';

import { layer } from '@effect/vitest';
import { Effect, Fiber, Context } from 'effect';
import { TestClock } from 'effect/testing';
import { expect } from 'vitest';

import { HistoryQuery } from '@agent/runtime/historyQuery/HistoryQuery';

import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionLog } from '@shared/session/runHistory';

import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';

/**
 * The history query store, over a real session: a runaway statement must not
 * hold the store, and no statement may write to it.
 */

const withSession = <A, E>(
  body: (session: Context.Context<SessionServices>) => Effect.Effect<A, E>,
) => Effect.scoped(Effect.flatMap(isolatedTestSession(), body));

const query = (session: Context.Context<SessionServices>, sql: string) =>
  Effect.gen(function* () {
    yield* Context.get(session, SessionLog).drained;
    return yield* Context.get(session, HistoryQuery).query(sql, []);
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
  },
);
