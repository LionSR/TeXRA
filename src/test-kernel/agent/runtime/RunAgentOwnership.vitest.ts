/**
 * A root launch whose opening the store refuses, over a real store.
 *
 * Failure modes:
 * - a launch whose opening is refused leaves a run.
 */
import { layer } from '@effect/vitest';
import { Effect, Schema } from 'effect';
import { describe, expect } from 'vitest';

import { apiKeySecretName } from '@texra-ai/llm';
import { AgentConfigSchema, generateRunId } from '@texra-ai/worldline/schemas';
import { rootRun } from '@agent/runtime/rootLaunch';
import {
  persistentTestSession,
  sessionStoreFaults,
  storedRows,
} from '@test/support/storeFaults';
import { FakeHost } from '@test/support/testKernel';
import { TEXRA_APP, texraHosted } from '@test/support/texraApp';

const CONFIG = Schema.decodeUnknownSync(AgentConfigSchema)({
  label: 'assistant',
  system: 'Help with the task you are given, using your tools.',
  tools: ['read_file'],
  model: 'openai/gpt-5.6-sol',
  instruction: 'One answer.',
});

describe('root launch run ownership', () => {
  layer(texraHosted, { excludeTestServices: true })((it) => {
    // The host holds a key for the run's provider, so the launch reaches
    // its opening; the opening is refused, and no model is called.
    it.layer(
      FakeHost.layer({
        app: TEXRA_APP,
        secrets: { [apiKeySecretName('openai')]: 'sk-key' },
      }),
      { buildPerTest: true },
    )((it) => {
      it.effect(
        'a launch whose opening is refused fails as itself and leaves no run',
        () =>
          Effect.gen(function* () {
            const { roots } = yield* FakeHost;
            const session = yield* persistentTestSession();
            const runId = generateRunId();
            const faults = yield* sessionStoreFaults(roots.storage);
            yield* faults.failNext('appendAll', 'run.start');

            const error = yield* Effect.flip(
              rootRun({ config: CONFIG, runId, interactive: true }).pipe(
                Effect.provide(session),
              ),
            );
            expect(error.message).toContain('injected appendAll fault');
            expect(
              storedRows(roots.storage).filter((row) => row.run === runId),
            ).toEqual([]);
          }),
      );
    });
  });
});
