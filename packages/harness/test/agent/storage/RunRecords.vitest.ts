import { Effect, Schema, Context } from 'effect';
import { layer } from '@effect/vitest';
import { expect } from 'vitest';

import { RunIdSchema, AgentConfigSchema } from '@texra-ai/worldline/schemas';
import {
  readRunRecord,
  readAgentConfig,
  readRunDelivery,
  readRunEnd,
} from '@agent/storage/runOwnership';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { seedRunRecord } from '@test/support/runRecordSeeds';
import { runStart } from '@test/support/sessionRows';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

const runId = Schema.decodeUnknownSync(RunIdSchema)('abcdef');

/** The run's report as child delivery commits it. */
const seedReport = (
  session: Context.Context<SessionServices>,
  response: string,
) =>
  Context.get(session, SessionLog)
    .transact([
      {
        type: 'run.report',
        aggregateId: runId,
        delivery: { family: 'subagent', runId, response },
      },
    ])
    .pipe(Effect.asVoid);

/** `body` over the test's session, with the run `runId` started on it. */
const withStartedSession = <A, E>(
  body: (
    session: Context.Context<SessionServices>,
  ) => Effect.Effect<A, E, SessionServices>,
) =>
  Effect.gen(function* () {
    const session = yield* isolatedTestSession();
    yield* Context.get(session, SessionLog).transact([
      runStart(runId, { identity: { kind: 'agent', agent: 'worker' } }),
    ]);
    return yield* body(session).pipe(Effect.provide(session));
  });

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'canonical run records',
  (it) => {
    it.layer(FakeHost.layer({ workspaceRoot: '/workspace' }), {
      buildPerTest: true,
    })((it) => {
      it.effect(
        'preserves private values while display readers drain past their commits',
        () =>
          withStartedSession((session) =>
            Effect.gen(function* () {
              const log = Context.get(session, SessionLog);
              const config = Schema.decodeUnknownSync(AgentConfigSchema)({
                label: 'worker',
                model: 'openai/gpt-6.1-sol',
                instruction: 'private instruction',
              });
              yield* seedRunRecord(session, runId, config);
              yield* seedReport(session, 'private report');
              const facts = yield* log.facts(runId);
              expect(yield* readAgentConfig(facts)).toEqual(config);
              expect(yield* readRunDelivery(facts)).toMatchObject({
                response: 'private report',
              });
              const visible = yield* log.display(runId);
              // The configuration is the run's one `run.config` display
              // row; the report stays private.
              expect(visible.map((event) => event.type)).toEqual([
                'run.start',
                'run.config',
              ]);
              expect(
                Context.get(session, SessionViewAccess).reader.current().cursor,
              ).toBe(log.now());
            }),
          ),
      );

      it.effect('hides all private records at deletion', () =>
        withStartedSession((session) =>
          Effect.gen(function* () {
            const log = Context.get(session, SessionLog);
            yield* seedRunRecord(
              session,
              runId,
              Schema.decodeUnknownSync(AgentConfigSchema)({
                label: 'worker',
                model: 'openai/gpt-6.1-sol',
              }),
            );
            yield* seedReport(session, 'retained report bytes');
            yield* log.transact([
              {
                type: 'run.end',
                aggregateId: runId,
                outcome: 'completed',
                exit: { code: 0, timedOut: false },
                output: { response: 'done', files: [] },
              },
            ]);
            const facts = yield* log.facts(runId);
            expect(yield* readRunDelivery(facts)).toMatchObject({
              response: 'retained report bytes',
            });
            // The result is the terminal fact with the process's exit.
            expect(yield* readRunEnd(facts)).toEqual({
              outcome: 'completed',
              output: { response: 'done', files: [] },
              exit: { code: 0, timedOut: false },
            });
            yield* log.transact([
              {
                type: 'run.removed',
                aggregateId: runId,
              },
            ]);
            const deleted = yield* log.facts(runId);
            expect(deleted).toBeNull();
            expect(yield* readRunRecord(deleted)).toBeNull();
            expect(yield* readRunDelivery(deleted)).toBeNull();
            expect(yield* log.workspaceFiles(runId)).toEqual([]);
            expect(yield* readRunEnd(deleted)).toBeNull();
          }),
        ),
      );
    });
  },
);
