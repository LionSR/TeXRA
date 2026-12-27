/**
 * A process child's run (`launchProcessChild`): its one turn, and the end
 * the run programs share, over a real store.
 *
 * Failure modes:
 * - a process run whose output rows the store refused ends with its own
 *   verdict, where a native run whose rows the store refused ends failed;
 * - its end says failed while its parent is delivered the turn's clean
 *   result, and no view shows the loss;
 * - a stopped process run whose cleanup failed reports that failure to its
 *   parent, as if the process had failed on its own;
 * - a turn its tool could not build leaves the registered run without an end,
 *   and its parent waiting for a report;
 * - the instruction an agent child opens on reads as the person's message,
 *   where its parent wrote it.
 */
import { layer } from '@effect/vitest';
import { Context, Effect, Schema } from 'effect';
import { expect } from 'vitest';

import { RunRegistry } from '@agent/runtime/runRegistry';
import { launchProcessChild } from '@agent/runtime/processRun';
import { readRunReport, readRunEnd } from '@agent/storage/runOwnership';
import { AgentConfigSchema } from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  persistentTestSession,
  failNextAppend,
} from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'process run',
  (it) => {
    it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
      it.effect('ends failed when the store refused a row of its output', () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const session = yield* persistentTestSession();
          const parentId = yield* publishTestRunStart(session);
          yield* failNextAppend(roots.storage, 'process.output');
          const runId = yield* launchProcessChild({
            identity: { kind: 'process', tool: 'echo' },
            config: { name: 'echo', instruction: 'echo done' },
            description: 'Echo',
            turn: ({ logger, runId }) => ({
              run: Effect.as(logger.output('stdout', 'done\n'), {
                report: {
                  family: 'background',
                  runId,
                  response: 'Echoed.',
                },
              }),
              reportError: (error) => ({
                family: 'background',
                runId,
                message: error.message,
              }),
            }),
          }).pipe(
            Effect.provide(
              nativeToolTestLayer({
                run: { session, runId: parentId },
              }),
            ),
          );
          yield* (
            Context.get(session, RunRegistry).get(runId)?.drained ?? Effect.void
          );

          const facts = yield* Context.get(session, SessionLog).facts(runId);
          const [end, report] = yield* Effect.all([
            readRunEnd(facts),
            readRunReport(facts),
          ]).pipe(Effect.provide(session));
          expect(end).toMatchObject({
            outcome: 'failed',
            error: {
              kind: 'result-lost',
              message: expect.stringContaining(
                'Rows this run published were not written',
              ),
            },
          });
          // Its parent reads the same end: the delivery is an error, not
          // the turn's clean result.
          expect(report).toContain('<background-error');
          expect(report).toContain('Rows this run published were not written');
        }),
      );

      it.effect('reports a turn that throws as it is built', () =>
        Effect.gen(function* () {
          const session = yield* persistentTestSession();
          const parentId = yield* publishTestRunStart(session);
          const runId = yield* launchProcessChild({
            identity: { kind: 'process', tool: 'echo' },
            config: { name: 'echo', instruction: 'echo done' },
            description: 'Echo',
            turn: () => {
              throw new Error('No shell to run it.');
            },
          }).pipe(
            Effect.provide(
              nativeToolTestLayer({
                run: { session, runId: parentId },
              }),
            ),
          );
          yield* (
            Context.get(session, RunRegistry).get(runId)?.drained ?? Effect.void
          );

          const facts = yield* Context.get(session, SessionLog).facts(runId);
          const [end, report] = yield* Effect.all([
            readRunEnd(facts),
            readRunReport(facts),
          ]).pipe(Effect.provide(session));
          expect(end).toMatchObject({ outcome: 'failed' });
          expect(report).toContain('No shell to run it.');
        }),
      );

      it.effect("opens an agent on its parent's message", () =>
        Effect.gen(function* () {
          const session = yield* persistentTestSession();
          const parentId = yield* publishTestRunStart(session);
          const runId = yield* launchProcessChild({
            identity: { kind: 'agent', agent: 'codex', tool: 'codex' },
            config: Schema.decodeUnknownSync(AgentConfigSchema)({
              label: 'codex',
              model: 'codex',
              instruction: 'Check the second lemma.',
            }),
            description: 'Check the second lemma.',
            turn: ({ runId }) => ({
              run: Effect.succeed({ report: { family: 'codex', runId } }),
              reportError: (error) => ({
                family: 'codex',
                runId,
                message: error.message,
              }),
            }),
          }).pipe(
            Effect.provide(
              nativeToolTestLayer({
                run: { session, runId: parentId },
              }),
            ),
          );
          yield* (
            Context.get(session, RunRegistry).get(runId)?.drained ?? Effect.void
          );

          const log = Context.get(session, SessionLog);
          const parent = yield* log.facts(parentId);
          expect(yield* log.rows(runId, ['log'])).toMatchObject([
            {
              messageType: 'userMessage',
              message: 'Check the second lemma.',
              data: {
                from: { kind: 'run', runId: parentId, uid: parent?.start?.uid },
              },
            },
          ]);
        }),
      );

      it.effect('delivers nothing when a stop met a failed cleanup', () =>
        Effect.gen(function* () {
          const session = yield* persistentTestSession();
          const parentId = yield* publishTestRunStart(session);
          const runId = yield* launchProcessChild({
            identity: { kind: 'process', tool: 'watch' },
            config: { name: 'watch', instruction: 'watch' },
            description: 'Watch',
            turn: ({ runId }) => ({
              run: Effect.never.pipe(
                Effect.ensuring(Effect.die(new Error('The socket stayed.'))),
              ),
              reportError: (error) => ({
                family: 'background',
                runId,
                message: error.message,
              }),
            }),
          }).pipe(
            Effect.provide(
              nativeToolTestLayer({
                run: { session, runId: parentId },
              }),
            ),
          );
          const runs = Context.get(session, RunRegistry);
          const drained = runs.get(runId)?.drained ?? Effect.void;
          yield* runs.stop(runId, 'user');
          yield* drained;

          const facts = yield* Context.get(session, SessionLog).facts(runId);
          const [end, report] = yield* Effect.all([
            readRunEnd(facts),
            readRunReport(facts),
          ]).pipe(Effect.provide(session));
          // The end keeps the failure; the parent asked for no answer.
          expect(end).toMatchObject({
            outcome: 'cancelled',
            error: { message: expect.stringContaining('The socket stayed.') },
          });
          expect(report).toBeNull();
        }),
      );
    });
  },
);
