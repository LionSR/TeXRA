import { beforeEach, describe, expect, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';

import { RunIdSchema } from '@texra-ai/worldline/schemas';

import { logUserMessage } from '@agent/trace/traceLogs';

import { createTestRunTrace } from '@test/support/sessionTestUtils';
import type { AgentTrace } from '@texra-ai/worldline/plugins';

describe('logUserMessage', () => {
  let logger: AgentTrace;
  let runTrace: ReturnType<typeof createTestRunTrace>;

  beforeEach(() => {
    runTrace = createTestRunTrace(
      Schema.decodeUnknownSync(RunIdSchema)('a5e0e5'),
    );
    logger = runTrace.trace;
  });

  // #13662, #13874: "Fork from here" refills the fork's composer from the
  // row, so the row keeps what the follow-up attached, by blob address: a
  // pasted file swept from storage leaves the fork its media.
  it.effect('records the attached media a fork puts back in its composer', () =>
    Effect.gen(function* () {
      const pasted = {
        name: 'pasted-image-1.png',
        reference: '[Image #2]',
        mimeType: 'image/png',
        digest: 'a'.repeat(64),
      };
      yield* logUserMessage(logger, 'Literal [Image #1], see [Image #2]', {
        from: { kind: 'user' },
        attachments: ['image'],
        media: [pasted],
      });

      expect(runTrace.rows()[0]).toMatchObject({
        kind: 'user',
        attachments: ['image'],
        media: [pasted],
      });
    }),
  );
});
