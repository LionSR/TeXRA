/**
 * A script's awaited `program` call reuses a completed call with the same
 * name, arguments and inputs. The failure mode: the program's code changed
 * between the calls (here only a helper module it imports, its entry's
 * bytes the same), and the later call returned the earlier code's result
 * as the program's.
 */

// Node imports
import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

// Third-party imports
import { Context, Effect, Layer } from 'effect';
import { layer } from '@effect/vitest';
import { apiKeySecretName } from '@texra-ai/llm';
import { expect } from 'vitest';

// Local imports
import { projectMemoryDir } from '@agent/memory/memoryLayout';
import { ProgramTool } from '@agent/runtime/delegation/ProgramTool';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { SessionRoots } from '@platform/workspaceRoots';
import { SessionLog } from '@shared/session/runHistory';
import { ScriptTool } from '@tools/codemode/ScriptTool';
import type { ITool } from '@texra-ai/worldline/plugins';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import {
  scriptedModel,
  startedRun,
  textTurn,
  toolCallTurn,
  toolUseLoopLayer,
} from '@test/support/scriptedRunLayers';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

/** A tool as the step's registry holds it. */
type StepTool = ITool<Error, PluginToolServices>;

const HEADER = "export const description = 'Test.';\nexport const uses = [];\n";

/** The script both calls run: the agent's own program, which answers with
 *  the value its helper module exports. */
const CALL = {
  name: 'script',
  input: { code: "return await program('own:marker');" },
};

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'program result reuse',
  (it) => {
    // A configured key, so the child has a model to be named for.
    it.layer(
      FakeHost.layer({
        workspaceRoot: '/workspace',
        secrets: { [apiKeySecretName('openai')]: 'sk-key' },
      }),
      { buildPerTest: true },
    )((it) => {
      it.effect(
        'reuses an unchanged program and never answers with code that changed',
        () =>
          Effect.gen(function* () {
            const session = yield* isolatedTestSession();
            const runId = yield* startedRun(session);
            const programs = path.join(
              projectMemoryDir(Context.get(session, SessionRoots).storage),
              'programs',
            );
            const helper = (value: string) =>
              Effect.promise(() =>
                writeFile(
                  path.join(programs, 'helper.js'),
                  `${HEADER}export const value = '${value}';\nexport default async () => value;\n`,
                ),
              );
            yield* Effect.promise(() => mkdir(programs, { recursive: true }));
            yield* Effect.promise(() =>
              writeFile(
                path.join(programs, 'marker.js'),
                `${HEADER}export default async () => (await import('own:helper')).value;\n`,
              ),
            );
            yield* helper('A');
            const edit: StepTool = {
              definition: { name: 'edit', description: '', parameters: {} },
              call: () =>
                Effect.as(helper('B'), {
                  status: 'executed' as const,
                  output: 'edited',
                }),
            };
            yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
              Effect.provide(
                toolUseLoopLayer({
                  runId,
                  session,
                  tools: {
                    // cast: the built-ins' services are the dispatch's.
                    script: ScriptTool as unknown as StepTool,
                    program: ProgramTool as unknown as StepTool,
                    edit,
                  },
                  model: scriptedModel([
                    toolCallTurn([{ id: 'first', ...CALL }]),
                    toolCallTurn([{ id: 'unchanged', ...CALL }]),
                    toolCallTurn([{ id: 'edit', name: 'edit' }]),
                    toolCallTurn([{ id: 'changed', ...CALL }]),
                    textTurn('done'),
                  ]).model,
                  stopAfterCycle: true,
                }).pipe(Layer.provideMerge(nodePlatformLayer)),
              ),
            );
            const log = Context.get(session, SessionLog);
            yield* log.drained;
            const results = new Map(
              (yield* log.rows(runId, ['tool.result'])).map(({ payload }) => [
                payload.callId,
                payload.result,
              ]),
            );
            expect(results.get('first/0')).toMatchObject({
              status: 'executed',
              value: { structured: 'A' },
            });
            expect(results.get('unchanged/0')).toMatchObject({
              status: 'executed',
              value: { structured: 'A' },
              reusedFrom: 'first/0',
            });
            expect(results.get('changed/0')).toMatchObject({
              status: 'error',
              name: 'StaleResult',
            });
          }),
      );
    });
  },
);
