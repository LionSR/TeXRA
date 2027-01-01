import { layer } from '@effect/vitest';
import { Effect, Context, Schema } from 'effect';
import { expect } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { AgentConfigSchema, generateRunId } from '@texra-ai/worldline/schemas';
import { openedRun, RunRegistry } from '@agent/runtime/runRegistry';
import { SessionRoots } from '@platform/workspaceRoots';
import { configRow } from '@shared/session/runFacts';
import { runStart } from '@test/support/sessionRows';
import { publishTestRows } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'Context.Context<SessionServices>',
  (it) => {
    it.effect(
      'refuses a switch of an idle conversation to a model its stored backend cannot carry',
      () =>
        Effect.gen(function* () {
          const roots = (yield* FakeHost).roots;
          const session = yield* TestSession.open({
            ...roots,
            storage: `${roots.storage}/idle-switch`,
          });
          const runId = generateRunId();
          const config = Schema.decodeUnknownSync(AgentConfigSchema)({
            label: 'chat',
            model: 'anthropic/claude-sonnet-5-6',
            instruction: 'Outline the proof.',
          });
          yield* publishTestRows(yield* sessionHandleOf(session), [
            runStart(runId, { takesFollowUps: true }),
            configRow(runId, config, {
              modelId: config.model,
              backend: 'anthropic',
            }),
          ]);
          const refusal = yield* session
            .request({ kind: 'run.model', runId, model: 'openai/gpt-6.2-sol' })
            .pipe(Effect.flip);
          expect(refusal.message).toContain('different conversation format');
          // A picker asks first, and hears the same sentence.
          const { refused } = yield* session.request({
            kind: 'run.modelCheck',
            runId,
            models: ['openai/gpt-6.2-sol', 'anthropic/claude-opus-5-6'],
          });
          expect(refused).toEqual({ 'openai/gpt-6.2-sol': refusal.message });
        }),
    );

    it.effect('refuses run work once the session has closed', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession();
        yield* (yield* Sessions).close(Context.get(session, SessionRoots));
        const refusal = yield* Context.get(session, RunRegistry)
          .start(
            generateRunId(),
            Effect.succeed(openedRun(undefined, Effect.never, (exit) => exit)),
          )
          .pipe(Effect.flip);
        expect(refusal.message).toBe(
          'Cannot register run work after session disposal.',
        );
      }),
    );
  },
);
