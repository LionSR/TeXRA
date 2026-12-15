import { layer } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { expect } from 'vitest';

import { AgentConfigSchema } from '@texra-ai/worldline/schemas';
import { submitFollowUp } from '@agent/followUp/ToolUseFollowUp';
import { seedRunRecord } from '@test/support/runRecordSeeds';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  isolatedTestSession,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';

// The file's process default session, beside the one each case opens.
layer(Layer.provideMerge(TestSession.layer(), SessionGraph.hosted), {
  excludeTestServices: true,
})('sendFollowUp host-path session routing', (it) => {
  it.effect(
    'resolves the follow-up target against the passed session, not the process default',
    () =>
      Effect.gen(function* () {
        const processSession = yield* isolatedTestSession();
        const parentRun = yield* publishTestRunStart(processSession);
        yield* seedRunRecord(
          processSession,
          parentRun,
          Schema.decodeUnknownSync(AgentConfigSchema)({
            label: 'chat',
            model: 'test-model',
          }),
        );

        // A host-path caller (outside any run ALS, like the desktop IPC handler)
        // that passes its process session sees the live child and queues.
        expect(
          yield* submitFollowUp(
            parentRun,
            { text: 'continue', from: { kind: 'user' as const } },
            {},
          ).pipe(Effect.provide(processSession)),
        ).toEqual({ status: 'queued' });

        // A message sent through a different project cannot reach this run.
        expect(
          yield* submitFollowUp(
            parentRun,
            { text: 'continue', from: { kind: 'user' as const } },
            {},
          ).pipe(Effect.provide(yield* testSessionHandle)),
        ).toEqual({
          status: 'failed',
          message: 'This task is no longer in this project.',
        });
      }),
  );
});
