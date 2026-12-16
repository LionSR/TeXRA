import { layer } from '@effect/vitest';
/** Completed conversation reads and task reads through the archive facade. */
import { Effect, Schema, Context } from 'effect';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import { API_KEY_ENV_NAMES } from '@texra-ai/llm';

import {
  type AgentConfig,
  AgentConfigSchema,
  MESSAGE_TYPES,
  RunIdSchema,
} from '@texra-ai/worldline/schemas';
import { resumeRun } from '@agent/runtime/resumeRun';
import { SessionRoots } from '@platform/rootedFs';
import { SessionLog } from '@shared/session/runHistory';
import { createTempDirPlatform } from '@test/support/tempDirPlatform';
import { useTempDirs } from '@test/support/tempDirs';
import { outputOf } from '@test/support/toolResultFields';
import {
  publishTestRunStart,
  publishTestRows,
  seedRows,
} from '@test/support/sessionTestUtils';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { seedRunRecord } from '@test/support/runRecordSeeds';
import {
  FakeHost,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';
import { TEXRA_APP, texraHosted } from '@test/support/texraApp';
import { ExecutionsTool } from '@tools/ExecutionsTool';
import {
  readCompletedRunConversation,
  readLatestReply,
} from '@agent/storage/completedRunArchive';

const tempDirs = useTempDirs();

function runConfig(
  label: string,
  model = 'deepseek/deepseek-v4-pro',
): AgentConfig {
  return Schema.decodeUnknownSync(AgentConfigSchema)({
    label,
    model,
  });
}

// Live clock: the session's publisher and the resume run on real turns.
layer(texraHosted, { excludeTestServices: true })(
  'completedRunArchive facade',
  (it) => {
    it.layer(
      FakeHost.layer(() =>
        createTempDirPlatform('texra-archive-', tempDirs, TEXRA_APP),
      ),
      { buildPerTest: true },
    )((it) => {
      beforeEach(() => {
        // The session runtime reads key variables from the process environment;
        // a blank one counts as unset, so the resume below finds no key whatever
        // the developer's or CI's shell holds.
        for (const name of API_KEY_ENV_NAMES) vi.stubEnv(name, '');
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it.effect(
        'reconstructs both turns after a production resume that failed before it entered the run',
        () =>
          Effect.gen(function* () {
            const runId = Schema.decodeSync(RunIdSchema)('0aa1110aa111');
            const config = runConfig('assistant');

            // The session over the host's roots, on its persistent store.
            const stored = yield* TestSession.open((yield* FakeHost).roots, {
              persistent: true,
              answeredFromView: true,
            });
            const session = yield* sessionHandleOf(stored);
            yield* publishTestRunStart(session, runId);
            yield* seedRunRecord(session, runId, config);
            yield* publishTestRows(session, [
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                messageType: MESSAGE_TYPES.USER_MESSAGE,
                message: 'Prove the first lemma.',
              },
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                messageType: MESSAGE_TYPES.MODEL_RESPONSE,
                message: 'First proof.',
              },
            ]);

            // The one fact a resume reads: the run's opening `run.position`.
            yield* seedRows(Context.get(session, SessionLog))([
              {
                type: 'run.position',
                aggregateId: runId,
                payload: { at: 'turn.ready', turn: 0 },
              },
            ]);

            // The second turn, as a run that continued would have left it.
            yield* publishTestRows(session, [
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                messageType: MESSAGE_TYPES.USER_MESSAGE,
                message: 'Now prove the second lemma.',
              },
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                messageType: MESSAGE_TYPES.MODEL_RESPONSE,
                message: 'Second proof.',
              },
            ]);

            // The resumed launch stops before it enters the run (no provider key
            // binds its model): it writes nothing.
            expect(
              (yield* Effect.flip(
                resumeRun(runId, {}).pipe(Effect.provide(session)),
              )).message,
            ).toContain('Missing API key');

            const archived = yield* readCompletedRunConversation(runId).pipe(
              Effect.provide(session),
            );
            expect(archived).toEqual([
              {
                kind: 'user-message',
                parts: [{ type: 'text', text: 'Prove the first lemma.' }],
              },
              { kind: 'assistant-text', text: 'First proof.' },
              {
                kind: 'user-message',
                parts: [{ type: 'text', text: 'Now prove the second lemma.' }],
              },
              { kind: 'assistant-text', text: 'Second proof.' },
            ]);

            const toolLayer = nativeToolTestLayer({
              run: { session, runId, toolPolicy: {} },
              roots: Context.get(session, SessionRoots),
            });

            const firstPage = yield* callTool(ExecutionsTool, {
              path: `/executions/${runId}/conversation`,
              offset: 0,
              limit: 2,
            }).pipe(Effect.provide(toolLayer));
            const secondPage = yield* callTool(ExecutionsTool, {
              path: `/executions/${runId}/conversation`,
              offset: 2,
              limit: 2,
            }).pipe(Effect.provide(toolLayer));
            expect(outputOf(firstPage)).toContain(
              'Returned message interval: [0, 2)',
            );
            expect(outputOf(firstPage)).toContain('Next offset: 2');
            expect(outputOf(firstPage)).not.toContain(
              'Now prove the second lemma.',
            );
            expect(outputOf(secondPage)).toContain(
              'Returned message interval: [2, 4)',
            );
            expect(outputOf(secondPage)).toContain('Next offset: none');
            expect(outputOf(secondPage)).not.toContain(
              'Prove the first lemma.',
            );

            // A later thought is private. Its placeholder cannot replace
            // the answer returned to a coordinating project.
            yield* publishTestRows(session, [
              {
                type: 'log',
                aggregateId: runId,
                level: 'info',
                messageType: MESSAGE_TYPES.THINKING,
                message: 'Consider another proof.',
              },
            ]);
            expect(
              yield* readLatestReply(runId).pipe(Effect.provide(session)),
            ).toBe('Second proof.');
            expect(
              yield* stored.records(runId).readConversationPreview,
            ).toEqual({
              messageCount: 5,
              messages: [
                {
                  index: 4,
                  role: 'assistant',
                  content: 'Second proof.',
                  truncated: false,
                },
              ],
            });
          }),
      );
    });
  },
);
