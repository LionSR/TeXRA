// The TUI host's side of the request protocol: the bypass a decision turns
// on. A run asks through the session's one door (`openRequest`); the
// surface answers with `request.decide`, which gives the waiting asker its
// decision.

import { layer } from '@effect/vitest';
import { Context, Effect, Fiber, Layer, Schema } from 'effect';
import { expect, vi } from 'vitest';

import {
  RunIdSchema,
  type RequestPayload,
  type RunId,
} from '@texra-ai/worldline/schemas';
import {
  attachInteractions,
  Interactions,
} from '@agent/runtime/HostInteractions';
import { openRequest as openRunRequest } from '@agent/runtime/requests';
import { currentApproval } from '@cli/chat/tui/state/approvalQueue';
import { scopeRunner } from '@cli/chat/scopeRunner';
import { notices } from '@cli/chat/tui/state/transcript';
import { bindSessionView } from '@cli/chat/tui/state/sessionView';
import { startChat, rootRunId } from '@cli/chat/tui/state/cliState';
import { createTuiHostInteractions } from '@cli/chat/tui/state/subscribeApprovals';
import { untilSignal } from '@test/cli/fixtures/untilSignal';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { createTuiCliContext } from '@test/cli/fixtures/cliContext';
import { spyOnStreamWrite } from '@test/cli/fixtures/streamWriteSpy';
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
import {
  APPROVE_SESSION_ACTION,
  type SurfaceDecision,
} from '@texra/shared/session/surfaceDecision';

/** The file's session as the harness holds it: its requests, interactions,
 *  log and view. */
/**
 * Close whatever the test did not answer: a request left open outlives its
 * test on the file's session, so the next one would read it at the head.
 */
const cancelOpenRequests = Effect.gen(function* () {
  const session = yield* testSessionHandle;
  for (const request of Context.get(session, SessionViewAccess).current()
    .requests) {
    yield* (yield* TestSession)
      .request({
        kind: 'request.decide',
        runId: request.runId,
        requestId: request.requestId,
        decision: { action: 'cancel', cause: 'Test finished.' },
      })
      .pipe(Effect.ignore);
  }
  yield* Context.get(session, SessionLog).drained;
  startChat();
});

/**
 * Attach the TUI presentation host for one test, in a fresh conversation,
 * until its scope closes, over the host's own settings. It answers nothing on its own: it stages
 * what a request needs before it can be shown. The scope's close detaches
 * it and cancels the requests left open.
 */
const tui = Effect.gen(function* () {
  // A fresh conversation: the chat's root decides where this file's runs
  // hang, and an earlier suite in the worker may have left its own.
  startChat();
  const cliContext = createTuiCliContext();
  yield* setTestApprovalPolicy(cliContext.approvalPolicy);
  const session = yield* testSessionHandle;
  yield* Effect.addFinalizer(() => cancelOpenRequests);
  const interactions = createTuiHostInteractions({
    requests: yield* TestSession,
    chat: scopeRunner(yield* SessionGraph.runtime, yield* Effect.scope),
  });
  yield* Effect.addFinalizer(() => Effect.sync(interactions.dispose));
  yield* attachInteractions(Context.get(session, Interactions), interactions);
  return interactions;
});

/** Run ids are hex-branded, so a readable case label hashes to a stable one. */
function runIdFor(label: string): RunId {
  let hash = 0x811c9dc5;
  for (const character of label) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  }
  return Schema.decodeUnknownSync(RunIdSchema)(
    hash.toString(16).padStart(8, '0'),
  );
}

/** The runs this file opens requests on, each started and held here before
 *  its first request opens, as a run that asks is. */
const started = new Set<RunId>();

function ensureRun(runId: RunId) {
  return Effect.gen(function* () {
    const root = rootRunId.get();
    if (root === undefined) rootRunId.set(runId);
    if (started.has(runId)) return;
    started.add(runId);
    const session = yield* testSessionHandle;
    yield* publishTestRunStart(session, runId, { parent: root ?? null });
    yield* holdTestRun(session, runId);
  });
}

/** Ask through the protocol the TUI host answers: a request of the run the
 *  session view lists, answered by the decision a surface gives. A command
 *  is the shell's, which the run's command grant answers. */
function openRequest(runId: RunId, payload: RequestPayload) {
  return Effect.gen(function* () {
    yield* ensureRun(runId);
    const session = yield* testSessionHandle;
    return yield* openRunRequest(
      runId,
      `${payload.kind}-${crypto.randomUUID()}`,
      payload,
      { ...(payload.kind === 'bash' && { operation: 'bash' }) },
    ).pipe(Effect.provide(session));
  });
}

/** Answer the request the modal is showing, with the attached host's
 *  `performHost`. */
const decideCurrent = (
  performHost: (command: HostCommand) => void,
  decision: SurfaceDecision,
) =>
  Effect.gen(function* () {
    currentApproval.get()?.decide(
      {
        requests: yield* TestSession,
        chat: scopeRunner(yield* SessionGraph.runtime, yield* Effect.scope),
        performHost,
      },
      decision,
    );
  });

/** Done once the modal shows a `kind` request whose data matches `data`. */
const untilApproval = (kind: string, data: { readonly runId: RunId }) =>
  untilSignal(() => {
    const pending = currentApproval.get();
    return pending?.payload.kind === kind && pending.runId === data.runId;
  });

/** The stored rows of `type` on `runId`, as the session's store holds them,
 *  their data decoded. */
const storedOf = (runId: RunId, type: string) =>
  Effect.gen(function* () {
    const session = yield* testSessionHandle;
    yield* Context.get(session, SessionLog).drained;
    const { roots } = yield* FakeHost;
    return storedRows(roots.storage)
      .filter((row) => row.run === runId && row.type === type)
      .map((row): unknown => JSON.parse(row.data));
  });

/** The session's view bound into the TUI's signal for the file, as the chat
 *  entry binds it. */
const boundSessionView = Layer.effectDiscard(
  Effect.gen(function* () {
    const view = Context.get(yield* testSessionHandle, SessionViewAccess);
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
      const { performHost } = yield* tui;
      const runId = runIdFor('bash-bypass');
      const pending = yield* Effect.forkChild(
        openRequest(runId, {
          kind: 'bash',
          data: { command: 'echo ok' },
        }),
      );

      yield* untilApproval('bash', { runId });
      yield* decideCurrent(performHost, { action: APPROVE_SESSION_ACTION });
      expect(yield* Fiber.join(pending)).toMatchObject({ action: 'approve' });
      // The grant the approval offered is the run's own from now on.
      expect(yield* storedOf(runId, 'approval.policy')).toMatchObject([
        { snapshot: { own: { bash: 'on' } } },
      ]);
    }),
  );

  it.effect(
    "shows a failure the session presents in the transcript, not on Ink's stderr",
    () =>
      Effect.gen(function* () {
        const interactions = yield* tui;
        let stderr = '';
        spyOnStreamWrite(process.stderr, (chunk) => {
          stderr += chunk;
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => vi.restoreAllMocks()),
        );
        interactions.emit?.('requestShowError', {
          message: 'The run failed.',
        });

        expect(stderr).toBe('');
        expect(notices.get().map(({ row }) => row)).toMatchObject([
          { kind: 'error', summary: { full: 'The run failed.' } },
        ]);
      }),
  );
});
