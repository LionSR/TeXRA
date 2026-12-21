import { runViewOf } from '@shared/session/sessionView';
import { layer } from '@effect/vitest';
import { Effect, Context, Schema } from 'effect';
import { expect } from 'vitest';
import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { endRunRows } from '@agent/storage/runLifecycle';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

const id = Schema.decodeUnknownSync(RunIdSchema)('bbb001');

/** The test's session, with the run `id` started on it. */
const startedSession = Effect.gen(function* () {
  const session = yield* isolatedTestSession();
  yield* publishTestRunStart(session, id);
  return session;
});

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'run metadata updates',
  (it) => {
    it.layer(FakeHost.layer({ workspaceRoot: '/workspace' }), {
      buildPerTest: true,
    })((it) => {
      it.effect(
        'preserves description and outcome when independent facts overlap',
        () =>
          Effect.gen(function* () {
            const session = yield* startedSession;
            yield* Effect.all(
              [
                Context.get(session, SessionLog).transact([
                  {
                    type: 'run.description',
                    by: 'model',
                    aggregateId: id,
                    description: 'A described session',
                  },
                ]),
                endRunRows(id, () => ({
                  outcome: 'completed',
                })).pipe(Effect.provide(session)),
              ],
              { concurrency: 'unbounded' },
            );
            expect(
              runViewOf(
                (yield* Context.get(session, SessionViewAccess).reader.read([
                  id,
                ])).listing,
                id,
              ),
            ).toMatchObject({
              description: 'A described session',
              standing: { kind: 'ended', outcome: 'completed' },
            });
          }),
      );
    });
  },
);
