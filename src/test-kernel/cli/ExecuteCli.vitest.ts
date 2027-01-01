/**
 * `executeCliConfig`, the headless run every CLI command starts, over a real
 * session.
 *
 * Failure modes:
 * - a launch the session refuses as it opens (a conversation with no task)
 *   reaches the crash handler instead of being shown as a refusal.
 */
// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Layer, Result } from 'effect';
import { describe, expect } from 'vitest';

// Local imports
import { apiKeySecretName } from '@texra-ai/llm';
import type { AgentConfigPayload } from '@texra-ai/worldline/schemas';
import {
  provideCliInvocation,
  type CliContext,
} from '@cli/runtime/platform/cliContext';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { ServiceUnavailable } from '@texra/controllers/server/client';
import { executeCliConfig } from '@cli/runtime/headless/executeCli';
import { createTestCliContext } from '@test/cli/fixtures/cliContext';
import { useCapturedStdio } from '@test/cli/fixtures/streamWriteSpy';
import { FakeHost, SessionGraph, TestSession } from '@test/support/testKernel';

/** The CLI context of a headless run in the host's workspace. */
const headless = Effect.map(FakeHost, ({ roots }) =>
  createTestCliContext({ cwd: roots.workspace }),
);

/** `config` run as `texra run` runs a tool-use agent, on the test's session
 *  and the host's shutdown scope. */
const runHeadless = (config: AgentConfigPayload, context: CliContext) =>
  Effect.gen(function* () {
    const session = yield* TestSession;
    return yield* executeCliConfig(config, context, {
      services: {
        session: Effect.succeed(session),
        service: Result.fail(
          new ServiceUnavailable({
            reason: 'no service',
            failure: { kind: 'none' },
          }),
        ),
        shutdownScope: (yield* FakeHost).platform.shutdownScope,
      },
      recoveryInputIsDurable: true,
    }).pipe(provideCliInvocation(context));
  });

describe('executeCliConfig', () => {
  const written = useCapturedStdio();

  layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.layer(
      Layer.provideMerge(
        TestSession.layer(undefined, {
          persistent: true,
          answeredFromView: true,
        }),
        // The host holds a key for the run's provider, so the launch
        // reaches the session, which refuses it; no model is called.
        FakeHost.layer({
          secrets: { [apiKeySecretName('openai')]: 'sk-key' },
        }),
      ),
      { buildPerTest: true },
    )((it) => {
      it.effect('shows a launch refused as it opens and exits 1', () =>
        Effect.gen(function* () {
          const ended = yield* runHeadless(
            {
              label: 'command_runner',
              system: 'Run one command.',
              tools: ['bash'],
              model: 'openai/gpt-6.2-sol',
              instruction: '',
            },
            yield* headless,
          );
          expect(ended).toEqual({ exitCode: CliExitCode.AgentError });
          expect(written.stderr).toContain(
            'A conversation requires a non-empty task.',
          );
        }),
      );
    });
  });
});
