import { layer } from '@effect/vitest';
import { Context, Effect } from 'effect';
import { expect } from 'vitest';

import { callRequests, requestApproval } from '@agent/runtime/requests';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { autoDecideRequests } from '@test/agent/progressTestUtils';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

const command = { kind: 'bash', data: { command: 'echo ok' } } as const;
const nativeTrust = {
  kind: 'pluginTrust',
  data: {
    plugin: 'notes',
    digest: 'a'.repeat(64),
    path: '/plugins/notes',
    native: true,
    review: [],
  },
} as const;
const question = {
  questions: [
    {
      question: 'Which bound?',
      options: [{ label: 'Upper' }, { label: 'Lower' }],
      multiSelect: false,
      allowFreeText: false,
    },
  ],
};

/** What each ask of one run of `session` was answered. */
const answers = (session: Context.Context<SessionServices>) =>
  Effect.gen(function* () {
    const runId = yield* publishTestRunStart(session);
    const { askUser } = yield* callRequests(runId);
    const asked = yield* Effect.all({
      command: requestApproval({ runId }, command),
      hookedCommand: requestApproval({ runId, hookAsks: true }, command),
      nativeTrust: requestApproval({ runId }, nativeTrust),
      question: askUser(question),
    });
    return Object.fromEntries(
      Object.entries(asked).map(([ask, { action }]) => [ask, action]),
    );
  }).pipe(Effect.provide(session));

// Live clock: requests are opened and answered on the session's log.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'what a run asks a person',
  (it) => {
    it.effect('denies it where nobody can answer, and runs the rest', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession({
          approvalPromptsUnavailable: true,
        });
        expect(yield* answers(session)).toEqual({
          command: 'approve',
          hookedCommand: 'deny',
          nativeTrust: 'deny',
          question: 'deny',
        });
      }),
    );

    // Failure mode: a question was denied unasked under Auto-approve, with a
    // person there to answer it.
    it.effect('puts questions, native trust and hooked calls to them', () =>
      Effect.gen(function* () {
        const { roots } = yield* FakeHost;
        const session = yield* Effect.flatMap(
          TestSession.open(
            { ...roots, storage: `${roots.storage}/asked` },
            { answeredFromView: true },
          ),
          sessionHandleOf,
        );
        const { opened } = yield* autoDecideRequests(session, ({ payload }) =>
          payload.kind === 'userQuestion'
            ? { action: 'submit', answers: { 'Which bound?': 'Upper' } }
            : { action: 'reject' },
        );
        expect(yield* answers(session)).toEqual({
          command: 'approve',
          hookedCommand: 'reject',
          nativeTrust: 'reject',
          question: 'submit',
        });
        expect(opened.map(({ payload }) => payload.kind)).toEqual([
          'bash',
          'pluginTrust',
          'userQuestion',
        ]);
      }),
    );
  },
);
