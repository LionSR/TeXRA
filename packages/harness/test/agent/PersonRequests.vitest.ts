import { layer } from '@effect/vitest';
import { Effect, Exit, Fiber, Queue } from 'effect';
import { expect } from 'vitest';

import { Questions } from '@shared/session/runHistory';
import {
  autoDecideRequests,
  decideRequest,
} from '@test/agent/progressTestUtils';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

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

/** A session whose view answers, in a store of its own. */
const answeredSession = Effect.gen(function* () {
  const { roots } = yield* FakeHost;
  const api = yield* TestSession.open(
    { ...roots, storage: `${roots.storage}/${crypto.randomUUID()}` },
    { answeredFromView: true },
  );
  return { api, session: yield* sessionHandleOf(api) };
});

// Live clock: questions are asked and answered on the session's log.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'what a run asks a person',
  (it) => {
    it.effect('denies a question where nobody can answer', () =>
      Effect.gen(function* () {
        const { roots } = yield* FakeHost;
        const session = yield* sessionHandleOf(
          yield* TestSession.open({
            ...roots,
            storage: `${roots.storage}/${crypto.randomUUID()}`,
          }),
        );
        const runId = yield* publishTestRunStart(session);
        const { action } = yield* Questions.use((questions) =>
          questions.ask(runId, question),
        ).pipe(Effect.provide(session));
        expect(action).toBe('deny');
      }),
    );

    // Failure mode: a question was denied unasked, with a
    // person there to answer it.
    it.effect('puts a question to the person who can answer', () =>
      Effect.gen(function* () {
        const { session } = yield* answeredSession;
        const runId = yield* publishTestRunStart(session);
        const answer = {
          action: 'submit' as const,
          answers: { 'Which bound?': 'Upper' },
        };
        yield* autoDecideRequests(session, () => answer);
        const given = yield* Questions.use((questions) =>
          questions.ask(runId, question),
        ).pipe(Effect.provide(session));
        expect(given).toEqual(answer);
      }),
    );

    // Failure mode: the same call asks again, and an answer given in an old
    // window lands on the new question.
    it.effect('keeps a late answer from a question asked again', () =>
      Effect.gen(function* () {
        const listed = yield* Queue.unbounded<string>();
        const { api, session } = yield* answeredSession;
        const runId = yield* publishTestRunStart(session);
        yield* autoDecideRequests(session, ({ requestId }) => {
          Queue.offerUnsafe(listed, requestId);
          return null;
        });
        const ask = Effect.forkChild(
          Questions.use((questions) => questions.ask(runId, question)).pipe(
            Effect.provide(session),
          ),
        );
        const first = yield* ask;
        const earlier = yield* Queue.take(listed);
        yield* Fiber.interrupt(first);
        const second = yield* ask;
        const requestId = yield* Queue.take(listed);
        const late = yield* api
          .request({
            kind: 'request.decide',
            runId,
            requestId: earlier,
            decision: { action: 'submit', answers: {} },
          })
          .pipe(Effect.exit);
        expect(Exit.isFailure(late)).toBe(true);
        yield* decideRequest(session, { runId, requestId }, { action: 'skip' });
        expect((yield* Fiber.join(second)).action).toBe('skip');
      }),
    );
  },
);
