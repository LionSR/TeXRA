import { layer } from '@effect/vitest';
import { Effect, Layer, Schema, Context } from 'effect';
import { assert, expect } from 'vitest';

import { apiKeySecretName } from '@texra-ai/llm';
import { AgentConfigSchema, type RunId } from '@texra-ai/worldline/schemas';
import { mcpConfigPathOf } from '@texra-ai/worldline/host';
import { ModelInvoker } from '@agent/runtime/ModelInvoker';
import { stepFor } from '@agent/runtime/loop/step';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import {
  AgentRun,
  agentRunLayer,
  type RunLaunch,
} from '@agent/runtime/run/AgentRun';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { RunHistory } from '@shared/session/runHistory';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import {
  createFakeWorkspaceRoots,
  FakeSecrets,
} from '@test/support/FakePlatform';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';
import { texraPlugins } from '@texra/tools/registry';
import { nativeCopiesDir } from '@common/plugins/installedPlugins';
import { pluginCatalogLayer } from '@tools/pluginCatalog';
import { toolTable } from '@tools/toolTable';

import { testLaunch } from '@test/support/scriptedRunLayers';
import { noopTrace } from '@test/support/noopTrace';
import { AppSignals, AppState, Secrets } from '@texra-ai/worldline/plugins';
import { HARNESS_APP } from '@test/support/FakePlatform';

/** A launch that runs one cycle. */
function oneShotLaunch(runId: RunId, config: RunLaunch['config']): RunLaunch {
  return testLaunch(runId, {
    config: { ...config, instruction: 'Do the thing.' },
    // Headless: the turn ends the run instead of waiting for input.
    toolPolicy: { stopAfterCycle: true },
  });
}

/** A model invoker that fails the turn, which ends the one-shot run. */
const failingInvokerLayer = Layer.succeed(ModelInvoker, {
  call: () => Effect.die(new Error('No compaction in this scenario.')),
  invoke: (cell) =>
    Effect.gen(function* () {
      return {
        kind: 'failed' as const,
        state: yield* cell.current,
        error: {
          source: 'model' as const,
          kind: 'transport' as const,
          message: 'No model answers in this scenario.',
        },
      };
    }),
});

/** The run's layer over a launch. */
function runLayer(session: Context.Context<SessionServices>, ctx: RunLaunch) {
  return Layer.mergeAll(
    failingInvokerLayer,
    nativeToolTestLayer({
      run: { runId: ctx.runId, session, toolPolicy: {} },
    }),
  ).pipe(
    Layer.provideMerge(agentRunLayer(ctx, { tools: [] })),
    Layer.provideMerge(Layer.succeedContext(session)),
    Layer.provideMerge(noHttpClientLayer),
    // The key every launch here binds its model with; no request is sent.
    Layer.provideMerge(
      Secrets.layer(
        new FakeSecrets({ [apiKeySecretName('openai')]: 'sk-key' }),
        HARNESS_APP.client,
      ),
    ),
    Layer.provideMerge(
      pluginCatalogLayer(
        toolTable(texraPlugins({ name: 'vscode' })),
        mcpConfigPathOf(createFakeWorkspaceRoots().storageRoot),
        nativeCopiesDir(createFakeWorkspaceRoots().globalStorage),
      ).pipe(
        Layer.provide(
          Layer.mergeAll(
            nodePlatformLayer,
            Layer.unwrap(
              FakeHost.useSync((host) =>
                AppState.layer(host.roots.globalState),
              ),
            ),
            AppSignals.layer,
          ),
        ),
      ),
    ),
    Layer.provideMerge(nodeSpawnerLayer),
  );
}

layer(
  Layer.provideMerge(
    SessionGraph.layer,
    FakeHost.layer({ workspaceRoot: process.cwd() }),
  ),
  { excludeTestServices: true },
)('run-scoped tool resolution', (it) => {
  it.effect('a resumed step names an activated skill it no longer offers', () =>
    Effect.gen(function* () {
      const session = yield* isolatedTestSession({ emit: () => {} });
      const runId = yield* publishTestRunStart(session);
      const config = Schema.decodeUnknownSync(AgentConfigSchema)({
        label: 'chat',
        model: 'openai/gpt-6.1-sol',
        workingDirectory: process.cwd(),
      });
      const warnings: string[] = [];
      const ctx = {
        ...oneShotLaunch(runId, config),
        logger: {
          ...noopTrace,
          warn: (message: string) => void warnings.push(message),
        },
      };
      yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
        Effect.provide(runLayer(session, ctx)),
        Effect.orDie,
      );

      // The user activated a Lean skill; the Lean plugin is not available
      // in this workspace when the run resumes.
      yield* Effect.gen(function* () {
        const state = yield* Context.get(session, RunHistory).load(runId);
        assert(state !== null);
        return yield* stepFor(
          yield* AgentRun,
          { ...state, input: { ...state.input, activated: ['lean-search'] } },
          false,
        );
      }).pipe(Effect.provide(runLayer(session, ctx)), Effect.orDie);

      expect(warnings).toContainEqual(
        expect.stringContaining('Skill "lean-search"'),
      );
    }),
  );
});
