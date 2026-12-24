// Third-party imports
import { Effect, Context, Fiber, Layer, Stream } from 'effect';
import { layer } from '@effect/vitest';
import { assert, expect } from 'vitest';

// Local imports
import type { RunId } from '@texra-ai/worldline/schemas';
import { requestToolEditApproval } from '@texra-ai/worldline/plugins';
import { humanGrant } from '@agent/runtime/runGrants';
import { Interactions } from '@agent/runtime/HostInteractions';
import { guardedToolCall, readCallInput } from '@agent/runtime/loop/toolGuard';
import { requestApproval } from '@agent/runtime/requests';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  Approvals,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { startedRun } from '@test/support/scriptedRunLayers';
import { holdTestRun } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  testSessionHandle,
  TestSession,
} from '@test/support/testKernel';

// Local file imports
import {
  autoDecideRequests,
  commandTool,
  createRecordingHost,
} from '@test/agent/progressTestUtils';

type Session = Context.Context<SessionServices>;

function inToolContext<A, E, R>(
  session: Session,
  interactions: ReturnType<typeof createRecordingHost>['interactions'],
  runId: RunId,
  run: () => Effect.Effect<A, E, R>,
) {
  return Effect.scoped(
    Effect.andThen(
      Context.get(session, Interactions).attach(interactions),
      run().pipe(
        Effect.provide(
          nativeToolTestLayer({
            run: { runId, session },
          }),
        ),
      ),
    ),
  );
}

// The file's session over a fresh host's roots, opened as a host whose
// person answers from the view: its runs' requests wait for a decision.
layer(
  TestSession.layer(undefined, { answeredFromView: true }).pipe(
    Layer.provideMerge(SessionGraph.layer),
    Layer.provideMerge(FakeHost.layer()),
  ),
  { excludeTestServices: true },
)('human prompt progress events', (it) => {
  it.effect('keeps bash and edit session bypasses independent', () =>
    Effect.flatMap(testSessionHandle, (session) =>
      Effect.gen(function* () {
        const explicit = createRecordingHost();
        const runId = yield* startedRun(session);
        const decided = yield* autoDecideRequests(session, () => ({
          action: 'approve',
        }));
        yield* Context.get(session, Approvals).change(
          runId,
          humanGrant(['toolEdit'], true),
        );

        const approval = yield* inToolContext(
          session,
          explicit.interactions,
          runId,
          () =>
            guardedToolCall(
              commandTool,
              readCallInput(commandTool.definition, {
                command: 'echo still asks',
              }),
            ),
        );

        expect(approval).toMatchObject({ status: 'executed' });
        expect(decided.opened.at(-1)?.payload).toMatchObject({
          kind: 'bash',
          data: { command: 'echo still asks' },
        });

        // A bash bypass answers without asking; the edit bypass above is not
        // what silenced it.
        yield* Context.get(session, Approvals).change(
          runId,
          humanGrant(['bash'], true),
        );

        const bypassed = yield* inToolContext(
          session,
          explicit.interactions,
          runId,
          () =>
            guardedToolCall(
              commandTool,
              readCallInput(commandTool.definition, {
                command: 'echo bypassed',
              }),
            ),
        );

        expect(bypassed).toMatchObject({ status: 'executed' });
        expect(decided.opened).toHaveLength(1);

        yield* Context.get(session, Approvals).change(
          runId,
          humanGrant(['toolEdit'], false),
        );

        const editApproval = yield* inToolContext(
          session,
          explicit.interactions,
          runId,
          () =>
            requestToolEditApproval({
              path: 'draft.tex',
              originalContent: 'old',
              proposedContent: 'new',
              sourceTool: 'test',
            }),
        );

        expect(
          decided.opened.filter(
            (request) => request.payload.kind === 'toolEdit',
          ),
        ).toHaveLength(1);
        expect(editApproval).toMatchObject({
          action: 'apply',
          appliedContent: 'new',
        });
      }).pipe(Effect.provide(nativeToolTestLayer())),
    ),
  );

  // A window that disconnects interrupts the decision it sent.
  it.effect('answers what a grant covers once the grant is recorded', () =>
    Effect.gen(function* () {
      const session = yield* testSessionHandle;
      const approvals = Context.get(session, Approvals);
      const { listings } = Context.get(session, SessionViewAccess).reader;
      const runId = yield* startedRun(session);
      yield* holdTestRun(session, runId);
      const command = { kind: 'bash', data: { command: 'echo ok' } } as const;
      yield* Effect.forEach([1, 2], () =>
        requestApproval({ runId }, command).pipe(
          Effect.provide(session),
          Effect.forkChild,
        ),
      );
      const waiting = yield* listings.pipe(
        Stream.map(({ requests }) => requests.map((r) => r.requestId)),
        Stream.filter((ids) => ids.length === 2),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      const [chosen] = waiting;
      assert(chosen !== undefined);
      const log = Context.get(session, SessionLog);
      const asked = log.now();
      const deciding = yield* (yield* TestSession)
        .request({
          kind: 'request.decide',
          runId,
          requestId: chosen,
          decision: { action: 'approve' },
          grant: 'bash',
        })
        .pipe(Effect.forkChild);
      // The view has yet to apply the grant this turn committed.
      yield* Effect.repeat(Effect.yieldNow, {
        until: () => log.now() > asked,
      });
      yield* Fiber.interrupt(deciding);
      yield* log.drained;

      expect(approvals.bypass(runId, 'bash')).toBe(true);
      for (const id of waiting)
        expect(yield* approvals.waiting(runId, id)).toBeUndefined();
    }),
  );
});
