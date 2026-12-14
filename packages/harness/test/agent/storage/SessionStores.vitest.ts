// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Context, Schema } from 'effect';
import { expect } from 'vitest';

// Local imports
import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  publishTestRunStart,
  publishTestRows,
} from '@test/support/sessionTestUtils';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'committed run removal',
  (it) => {
    it.effect(
      'detaches a retained child when the session receives a committed parent removal',
      () =>
        Effect.flatMap(isolatedTestSession(), (session) =>
          Effect.gen(function* () {
            const parent = Schema.decodeUnknownSync(RunIdSchema)('aa0001');
            const child = Schema.decodeUnknownSync(RunIdSchema)('bb0002');
            yield* publishTestRunStart(session, parent);
            yield* publishTestRunStart(session, child, { parent });
            const before = Context.get(session, SessionLog).now();
            yield* publishTestRows(session, [
              {
                type: 'run.removed',
                aggregateId: parent,
              },
            ]);
            expect(
              Context.get(session, SessionViewAccess).run(child)?.parentId,
            ).not.toBe(parent);
            expect(Context.get(session, SessionLog).now()).toBe(before + 1);
          }),
        ),
    );
  },
);
