/**
 * A run that starts an independent task (`task`), over a real store on the
 * validation model (`GOLDEN-TASK`, `validationModel.ts`).
 *
 * Failure modes:
 * - the task is launched as a child: it records a parent, and its end
 *   wakes the run that started it with a report nobody asked for;
 * - the task is launched to run once: it ends after its answer and takes
 *   no message from a person;
 * - stopping the run that started the task stops the task;
 * - the task forgets who started it, or loses the title its launcher gave
 *   it to a generated one.
 */
import { layer } from '@effect/vitest';
import { Context, Effect, Schema } from 'effect';
import { assert, describe, expect } from 'vitest';

import { submitFollowUp } from '@agent/followUp/ToolUseFollowUp';
import { rootRun } from '@agent/runtime/rootLaunch';
import { RunRegistry } from '@agent/runtime/runRegistry';
import {
  AgentConfigSchema,
  generateRunId,
  RunIdSchema,
} from '@texra-ai/worldline/schemas';
import {
  answersOf,
  persistentTestSession,
  REAL_RUN_TIMEOUT,
  storedRows,
  untilStored,
  validationHost,
  waitingAfter,
} from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

import { autoDecideRequests } from '../agent/progressTestUtils';

describe('a run that starts a task', { timeout: REAL_RUN_TIMEOUT }, () => {
  layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.layer(validationHost('texra-task-'))((it) => {
      it.effect('starts a top-level run that outlives it and takes input', () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const { storage } = roots;
          const session = yield* persistentTestSession();
          yield* autoDecideRequests(session, () => ({ action: 'approve' }));
          const runId = generateRunId();
          yield* rootRun({
            runId,
            interactive: true,
            config: Schema.decodeUnknownSync(AgentConfigSchema)({
              label: 'golden_task',
              system: 'GOLDEN-TASK: open tasks when asked.',
              tools: ['task'],
              model: 'openai/gpt-5.6-sol',
              instruction: 'Open a task.',
            }),
          }).pipe(Effect.provide(session), Effect.forkScoped);
          yield* untilStored(storage, waitingAfter(runId, 1, storage));

          const started = storedRows(storage).find(
            (row) => row.type === 'run.start' && row.run !== runId,
          );
          assert(started !== undefined, 'the task exists');
          const taskId = Schema.decodeUnknownSync(RunIdSchema)(started.run);
          // A root: no parent, and the caller's system text on the prompt.
          expect(started.parent).toBeNull();
          expect(JSON.parse(started.data)).toMatchObject({
            provenance: { kind: 'task', from: { id: runId } },
          });
          yield* untilStored(storage, waitingAfter(taskId, 1, storage));
          expect(answersOf(storage, taskId)).toStrictEqual(['Task answered.']);

          // Stopping the run that started it leaves it to answer a person.
          yield* Context.get(session, RunRegistry)
            .stop(runId, 'user')
            .pipe(Effect.provide(session));
          yield* submitFollowUp(
            taskId,
            { text: 'Anything new?', from: { kind: 'user' } },
            {},
          ).pipe(Effect.provide(session));
          yield* untilStored(storage, waitingAfter(taskId, 2, storage));
          const titles = storedRows(storage).flatMap((row) =>
            row.run === taskId && row.type === 'run.description'
              ? [JSON.parse(row.data).description]
              : [],
          );
          expect(titles).toStrictEqual(['Build report']);
          // The task's two answers woke nobody: its starter answered once.
          expect(answersOf(storage, runId)).toStrictEqual(['Opened.']);
        }),
      );
    });
  });
});
