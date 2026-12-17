import { runViewOf } from '@shared/session/sessionView';
import { layer } from '@effect/vitest';
import { Effect, Context, Layer, Schema } from 'effect';
import { expect } from 'vitest';
import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { runStart } from '@test/support/sessionRows';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

layer(
  Layer.provideMerge(
    SessionGraph.layer,
    FakeHost.layer({ workspaceRoot: '/workspace' }),
  ),
  { excludeTestServices: true },
)('persisted parent edge', (it) => {
  it.effect(
    'retains parent identity in the child creation even when reads exclude parent history',
    () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession();
        yield* publishTestRunStart(
          session,
          Schema.decodeUnknownSync(RunIdSchema)('aaa0ff'),
        );
        const rows = yield* Context.get(session, SessionLog).transact([
          runStart(Schema.decodeUnknownSync(RunIdSchema)('aaa010'), {
            identity: { kind: 'agent', agent: 'assistant' },
            parent: {
              id: Schema.decodeUnknownSync(RunIdSchema)('aaa0ff'),
              call: null,
            },
          }),
        ]);
        expect(rows[0]).toMatchObject({
          parent: { id: 'aaa0ff', uid: expect.any(String) },
        });
        const facts = yield* Context.get(session, SessionLog).facts(
          Schema.decodeUnknownSync(RunIdSchema)('aaa010'),
        );
        expect(facts?.start?.parent?.id).toBe('aaa0ff');
        const view = yield* Context.get(session, SessionViewAccess).reader.read(
          [],
        );
        expect(
          runViewOf(
            view.listing,
            Schema.decodeUnknownSync(RunIdSchema)('aaa010'),
          )?.parentId,
        ).toBe('aaa0ff');
      }),
  );
});
