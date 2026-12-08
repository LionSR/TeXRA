/**
 * `executeCliConfig`, the headless run every CLI command starts, over a real
 * session on the validation model: the CLI's own host interactions attach,
 * and the platform's shutdown leaves the run as it stands.
 *
 * Failure modes:
 * - a headless run (no prompt can be answered) is offered an approval-gated
 *   tool, under the default policy or `ask`;
 * - a run the platform's shutdown cut gets a stop or an end written for it
 *   (it would read as stopped, not interrupted), the command exits as
 *   anything but an interruption (130), or leaves no resume hint;
 * - a launch the session refuses as it opens (a conversation with no task)
 *   reaches the crash handler instead of being shown as a refusal.
 */
// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Effect, Exit, Fiber, Layer, Schema, Scope } from 'effect';
import { assert, describe, expect } from 'vitest';

// Local imports
import type { AgentConfigPayload } from '@texra-ai/worldline/schemas';
import { RunHistory } from '@shared/session/runHistory';
import {
  provideCliInvocation,
  type CliContext,
} from '@cli/runtime/platform/cliContext';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { GOLDEN_AGENTS } from '@cli/runtime/models/validationAgents';
import { executeCliConfig } from '@cli/runtime/headless/executeCli';
import { createTestCliContext } from '@test/cli/fixtures/cliContext';
import { useCapturedStdio } from '@test/cli/fixtures/streamWriteSpy';
import {
  REAL_RUN_TIMEOUT,
  storedRows,
  untilStored,
  VALIDATION_MODEL_ID,
  validationHost,
} from '@test/support/storeFaults';
import {
  FakeHost,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';

/** A stored `model.message` row's kind. */
const decodePayloadKind = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ payload: Schema.Struct({ kind: Schema.String }) }),
  ),
);

/** The CLI context of a headless run in the host's workspace. */
const headless = (overrides: Partial<CliContext> = {}) =>
  Effect.map(FakeHost, ({ roots }) =>
    createTestCliContext({ cwd: roots.workspace, ...overrides }),
  );

/** `config` run as `texra run` runs a tool-use agent, on the test's session
 *  and the host's shutdown scope. */
const runHeadless = (config: AgentConfigPayload, context: CliContext) =>
  Effect.gen(function* () {
    const session = yield* TestSession;
    return yield* executeCliConfig(config, context, {
      services: {
        session: Effect.succeed(session),
        shutdownScope: (yield* FakeHost).platform.shutdownScope,
      },
      recoveryInputIsDurable: true,
    }).pipe(provideCliInvocation(context));
  });

describe('executeCliConfig', { timeout: REAL_RUN_TIMEOUT }, () => {
  const written = useCapturedStdio();

  // Live clock: the run's model turns and the shutdown run in real time.
  layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.layer(
      Layer.provideMerge(
        TestSession.layer(undefined, {
          persistent: true,
          answeredFromView: true,
        }),
        validationHost('texra-run-'),
      ),
      { buildPerTest: true },
    )((it) => {
      it.effect('offers a headless ask run no approval-gated tool', () =>
        Effect.gen(function* () {
          // The run declares `bash`, which asks for approval.
          const run = yield* runHeadless(
            {
              ...GOLDEN_AGENTS.golden_effect,
              model: VALIDATION_MODEL_ID,
              instruction: 'Go.',
            },
            yield* headless({ approvalPolicy: 'ask' }),
          );
          assert(run.result !== undefined, 'the run ended');
          const handle = yield* testSessionHandle;
          const state = yield* Context.get(handle, RunHistory).load(
            run.result.runId,
          );
          const offered = state?.offeredTools?.map((tool) => tool.name);
          assert(offered !== undefined, 'the run was offered its tools');
          expect(offered).not.toContain('bash');
        }),
      );

      it.effect('shows a launch refused as it opens and exits 1', () =>
        Effect.gen(function* () {
          const ended = yield* runHeadless(
            {
              ...GOLDEN_AGENTS.golden_effect,
              model: VALIDATION_MODEL_ID,
              instruction: '',
            },
            yield* headless(),
          );
          expect(ended).toEqual({ exitCode: CliExitCode.AgentError });
          expect(written.stderr).toContain(
            'A conversation requires a non-empty task.',
          );
        }),
      );

      it.effect(
        'leaves a run the platform shutdown cut without a stop or an end and exits 130',
        () =>
          Effect.gen(function* () {
            const { platform, roots } = yield* FakeHost;
            // `GOLDEN-PARK` holds the turn on a release file nobody writes.
            const run = yield* Effect.forkChild(
              runHeadless(
                {
                  ...GOLDEN_AGENTS.golden_fork,
                  model: VALIDATION_MODEL_ID,
                  instruction: 'GOLDEN-PARK',
                },
                yield* headless(),
              ),
            );
            // The model call is in flight: its attempt is committed.
            yield* untilStored(roots.storage, (rows) =>
              rows.some(
                (row) =>
                  row.type === 'model.message' &&
                  decodePayloadKind(row.data).payload.kind === 'attempt',
              ),
            );
            yield* Scope.close(platform.shutdownScope, Exit.void);

            const ended = yield* Fiber.join(run);
            expect(ended).toEqual({ exitCode: CliExitCode.Interrupted });
            const rows = storedRows(roots.storage);
            const runId = rows.find((row) => row.type === 'run.start')?.run;
            assert(runId !== undefined, 'the run registered');
            expect(
              rows
                .filter((row) => row.run === runId)
                .map((row) => row.type)
                .filter((type) => type === 'run.stop' || type === 'run.end'),
            ).toEqual([]);
            expect(written.stderr).toContain(`texra resume ${runId}`);
          }),
      );
    });
  });
});
