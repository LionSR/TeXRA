// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Fiber, Layer, Context } from 'effect';
import { expect } from 'vitest';

// Local imports
import { requestToolEditApproval } from '@texra-ai/worldline/plugins';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionLog } from '@shared/session/runHistory';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { autoDecideRequests } from '@test/agent/progressTestUtils';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

type PendingToolEdit = Parameters<typeof requestToolEditApproval>[0];

/** The process, over a fresh host for the test. */
const perTest = Layer.provideMerge(
  SessionGraph.layer,
  FakeHost.layer({ workspaceRoot: '/workspace', config: {}, files: {} }),
);

// Live clock: the sessions' publishers and readers run on real turns.
layer(perTest, { buildPerTest: true, excludeTestServices: true })(
  'Concurrent session tool edit approval handlers',
  (it) => {
    it.effect('routes each in-flight request through its owning session', () =>
      Effect.gen(function* () {
        function makeRequest(tag: string): PendingToolEdit {
          return {
            path: `/workspace/${tag}.tex`,
            originalContent: `old-${tag}`,
            proposedContent: `new-${tag}`,
            sourceTool: 'write_file',
          };
        }

        /** A window that approves each edit its session asks about,
         *  applying `appliedContent`. */
        const attachWindow = (
          session: Context.Context<SessionServices>,
          appliedContent: string,
        ) =>
          autoDecideRequests(session, (request) =>
            request.payload.kind === 'toolEdit'
              ? {
                  action: 'approve',
                  edit: { kind: 'toolEdit', content: appliedContent },
                }
              : null,
          );

        const sessionA = yield* isolatedTestSession();
        const sessionB = yield* isolatedTestSession();
        const windowA = yield* attachWindow(sessionA, 'from-a');
        const windowB = yield* attachWindow(sessionB, 'from-b');

        const runA = yield* publishTestRunStart(sessionA);
        const runB = yield* publishTestRunStart(sessionB);
        yield* Effect.all(
          [
            Context.get(sessionA, SessionLog).drained,
            Context.get(sessionB, SessionLog).drained,
          ],
          {
            concurrency: 'unbounded',
          },
        );

        const call = (
          session: Context.Context<SessionServices>,
          runId: typeof runA,
          request: PendingToolEdit,
        ) =>
          requestToolEditApproval(request).pipe(
            Effect.provide(
              nativeToolTestLayer({
                run: { runId, session, toolPolicy: {} },
              }),
            ),
          );

        const requestA = yield* Effect.forkScoped(
          call(sessionA, runA, makeRequest('a')),
        );
        const requestB = yield* Effect.forkScoped(
          call(sessionB, runB, makeRequest('b')),
        );
        const [resultA, resultB] = yield* Effect.all([
          Fiber.join(requestA),
          Fiber.join(requestB),
        ]);

        expect(windowA.opened).toMatchObject([
          { payload: { data: { relativePath: 'a.tex' } } },
        ]);
        expect(windowB.opened).toMatchObject([
          { payload: { data: { relativePath: 'b.tex' } } },
        ]);
        expect(resultA).toMatchObject({
          action: 'apply',
          appliedContent: 'from-a',
        });
        expect(resultB).toMatchObject({
          action: 'apply',
          appliedContent: 'from-b',
        });
      }),
    );
  },
);
