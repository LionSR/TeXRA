// The TUI host's side of the request protocol: the bypass a decision turns
// on. A run asks through the session's one door (`requestApproval`); the
// surface answers with `request.decide`, which gives the waiting asker its
// decision.

import { layer } from '@effect/vitest';
import { computed } from '@lit-labs/signals';
import { Context, Effect, Fiber, Layer, Schema } from 'effect';
import { expect } from 'vitest';

import { RunIdSchema, type SessionRow } from '@texra-ai/worldline/schemas';
import {
  attachInteractions,
  Interactions,
} from '@agent/runtime/HostInteractions';
import { requestApproval } from '@agent/runtime/requests';
import { currentApproval } from '@cli/chat/tui/state/approvalQueue';
import { scopeRunner } from '@cli/chat/scopeRunner';
import { bindSessionView } from '@cli/chat/tui/state/sessionView';
import { startChat, rootRunId } from '@cli/chat/tui/state/cliState';
import { createTuiHostInteractions } from '@cli/chat/tui/state/subscribeApprovals';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  holdTestRun,
  publishTestRunStart,
  setTestApprovalPolicy,
} from '@test/support/sessionTestUtils';
import { storedRows } from '@test/support/storeFaults';
import {
  FakeHost,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import {
  APPROVE_SESSION_ACTION,
  type RunDecision,
} from '@texra/shared/session/surfaceDecision';

/**
 * Close whatever the test did not answer: a request left open outlives its
 * test on the file's session, so the next one would read it at the head.
 */
const cancelOpenRequests = Effect.gen(function* () {
  const session = yield* testSessionHandle;
  for (const request of Context.get(session, SessionViewAccess).reader.current()
    .listing.requests) {
    yield* (yield* TestSession)
      .request({
        kind: 'request.decide',
        runId: request.runId,
        requestId: request.requestId,
        decision: { action: 'deny', reason: 'Test finished.' },
      })
      .pipe(Effect.ignore);
  }
  yield* Context.get(session, SessionLog).drained;
  startChat();
});

/**
 * Attach the TUI presentation host for one test, in a fresh conversation,
 * until its scope closes, over the host's own settings. It answers nothing
 * on its own: it stages what a request needs before it can be shown. The
 * scope's close detaches it and cancels the requests left open.
 */
const tui = Effect.gen(function* () {
  // A fresh conversation: the chat's root decides where this file's runs
  // hang, and an earlier suite in the worker may have left its own.
  startChat();
  yield* setTestApprovalPolicy('ask');
  const session = yield* testSessionHandle;
  yield* Effect.addFinalizer(() => cancelOpenRequests);
  const interactions = createTuiHostInteractions({
    requests: yield* TestSession,
    chat: scopeRunner(yield* SessionGraph.runtime, yield* Effect.scope),
  });
  yield* Effect.addFinalizer(() => Effect.sync(interactions.dispose));
  yield* attachInteractions(Context.get(session, Interactions), interactions);
});

const runId = Schema.decodeUnknownSync(RunIdSchema)('0000ba5e');

/** Ask through the protocol the TUI host answers: a request of the run the
 *  session view lists, answered by the decision a surface gives. A command
 *  is the shell's, which the run's command grant answers. */
const openRequest = Effect.gen(function* () {
  rootRunId.set(runId);
  const session = yield* testSessionHandle;
  yield* publishTestRunStart(session, runId, { parent: null });
  yield* holdTestRun(session, runId);
  return yield* requestApproval(
    { runId },
    { kind: 'bash', data: { command: 'echo ok' }, grant: 'bash' },
  ).pipe(Effect.provide(session));
});

/** Answer the request the modal is showing. */
const decideCurrent = (decision: RunDecision) =>
  Effect.gen(function* () {
    currentApproval.get()?.decide(
      {
        requests: yield* TestSession,
        chat: scopeRunner(yield* SessionGraph.runtime, yield* Effect.scope),
      },
      decision,
    );
  });

/** Done once `holds` reads true of the chat's signals. */
const untilSignal = (holds: () => boolean): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const watched = computed(holds);
    if (watched.get()) return resume(Effect.void);
    const unsubscribe = subscribeToSignalChanges([watched], () => {
      if (!watched.get()) return;
      unsubscribe();
      resume(Effect.void);
    });
    return Effect.sync(unsubscribe);
  });

/** Done once the modal shows the run's command request. */
const untilApproval = untilSignal(() => {
  const pending = currentApproval.get();
  return pending?.payload.kind === 'bash' && pending.runId === runId;
});

/** The run's stored rows of `type`, as the session's store holds them. */
const storedOf = (type: SessionRow['type']) =>
  Effect.gen(function* () {
    const session = yield* testSessionHandle;
    yield* Context.get(session, SessionLog).drained;
    const { roots } = yield* FakeHost;
    return (yield* storedRows(roots.storage, runId)).filter(
      (row) => row.type === type,
    );
  });

/** The session's view bound into the TUI's signal for the file, as the chat
 *  entry binds it. */
const boundSessionView = Layer.effectDiscard(
  Effect.gen(function* () {
    const view = Context.get(
      yield* testSessionHandle,
      SessionViewAccess,
    ).reader;
    const unbind = bindSessionView(yield* SessionGraph.runtime, view);
    yield* Effect.addFinalizer(() => Effect.sync(unbind));
  }),
);

// One persistent session for the file, its view bound for the file. Live
// clock: the host's key work and the surface's decisions finish on real
// event-loop turns.
layer(
  boundSessionView.pipe(
    Layer.provideMerge(TestSession.layer(undefined, { persistent: true })),
    Layer.provideMerge(SessionGraph.hosted),
  ),
  { excludeTestServices: true },
)('TUI request decisions', (it) => {
  it.effect('sets the run bash bypass at the approval decision site', () =>
    Effect.gen(function* () {
      yield* tui;
      const pending = yield* Effect.forkChild(openRequest);

      yield* untilApproval;
      yield* decideCurrent({ action: APPROVE_SESSION_ACTION });
      expect(yield* Fiber.join(pending)).toMatchObject({ action: 'approve' });
      // The grant the approval offered is the run's own from now on.
      expect(yield* storedOf('approval.policy')).toMatchObject([
        { snapshot: { own: { bash: 'on' } } },
      ]);
    }),
  );
});
