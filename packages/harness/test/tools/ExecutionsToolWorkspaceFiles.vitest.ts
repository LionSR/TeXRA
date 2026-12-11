// Node imports
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { layer } from '@effect/vitest';

import { Effect, Layer, Schema } from 'effect';

import { expect } from 'vitest';

import {
  AgentConfigSchema,
  generateRunId,
  RunIdSchema,
} from '@texra-ai/worldline/schemas';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { seedEditedFiles, seedRunRecord } from '@test/support/runRecordSeeds';
import { createTempDirPlatform } from '@test/support/tempDirPlatform';
import { useTempDirs, withTempDirEffect } from '@test/support/tempDirs';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';
import { ExecutionsTool } from '@tools/ExecutionsTool';

const tempDirs = useTempDirs();

/** The test's session over the host's roots, as the harness holds it. */
/** A tool call under the test session's `tool-test` run. */
const toolTestCall = Layer.unwrap(
  Effect.map(testSessionHandle, (session) =>
    nativeToolTestLayer({
      // cast: a fixture run id; no stored run is read under it.
      run: { session, runId: generateRunId(), toolPolicy: {} },
    }),
  ),
);

/** A host in a temp directory of its own per test, and a session over its
 *  roots whose requests a person answers from the view. */
const perTest = Layer.provideMerge(
  TestSession.layer(undefined, { answeredFromView: true }),
  FakeHost.layer(() => createTempDirPlatform('texra-executions-', tempDirs)),
);

// Live clock: the session's publisher and readers run on real turns.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'ExecutionsTool',
  (it) => {
    it.layer(perTest, { buildPerTest: true })((it) => {
      it.effect(
        "rejects '..' path traversal in /executions/{id}/files/{path}",
        () =>
          Effect.gen(function* () {
            // A stored run, so the path is read past the run it names.
            yield* publishTestRunStart(
              yield* testSessionHandle,
              Schema.decodeSync(RunIdSchema)('abc123def456'),
            );
            const error = yield* Effect.flip(
              callTool(ExecutionsTool, {
                path: '/executions/abc123def456/files/../../../../../../etc/passwd',
              }),
            );

            expect(error.message).toContain("must not contain '..'");
          }).pipe(Effect.provide(toolTestCall)),
      );

      it.effect('rejects a wait on a run id no run answers to', () =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(
            callTool(ExecutionsTool, {
              path: '/executions',
              action: 'wait',
              ids: ['abc123def456'],
              timeout: 1,
            }),
          );

          expect(error.message).toContain('Run not found: abc123def456');
        }).pipe(Effect.provide(toolTestCall)),
      );

      it.effect('refuses unrecorded workspace file reads', () =>
        Effect.gen(function* () {
          const session = yield* testSessionHandle;
          yield* withTempDirEffect('texra-exec-files-', (workspace) =>
            Effect.gen(function* () {
              yield* Effect.promise(() =>
                writeFile(path.join(workspace, 'secret.md'), 'secret'),
              );
              // A stored run in this workspace whose settled calls edited
              // only `review.md`.
              const runId = Schema.decodeSync(RunIdSchema)('abc123');
              yield* publishTestRunStart(session, runId);
              yield* seedRunRecord(
                session,
                runId,
                Schema.decodeUnknownSync(AgentConfigSchema)({
                  label: 'chat',
                  model: 'deepseek/deepseek-v4-flash',
                  workingDirectory: workspace,
                }),
              );
              yield* seedEditedFiles(session, runId, ['review.md']);

              const error = yield* callTool(ExecutionsTool, {
                path: '/executions/abc123/workspace-files/secret.md',
              }).pipe(Effect.flip, Effect.provide(toolTestCall));

              expect(error.message).toContain('Workspace file not found');
            }),
          );
        }),
      );

      it.effect("lists a program run's recorded workspace files", () =>
        Effect.gen(function* () {
          const session = yield* testSessionHandle;
          yield* withTempDirEffect('texra-exec-files-', (workspace) =>
            Effect.gen(function* () {
              yield* Effect.promise(() =>
                writeFile(path.join(workspace, 'review.md'), 'review'),
              );
              // A program's run: its record is not an agent config, and
              // its script's calls edited `review.md` in its workspace.
              const runId = Schema.decodeSync(RunIdSchema)('def456');
              yield* publishTestRunStart(session, runId);
              yield* seedRunRecord(session, runId, {
                name: 'proofread',
                instruction: 'Proofread the draft.',
                workingDirectory: workspace,
              });
              yield* seedEditedFiles(session, runId, ['review.md']);

              const result = yield* callTool(ExecutionsTool, {
                path: '/executions/def456/workspace-files',
              }).pipe(Effect.provide(toolTestCall));

              expect(result.status).toBe('executed');
              expect(JSON.stringify(result)).toContain('review.md');
            }),
          );
        }),
      );
    });
  },
);
