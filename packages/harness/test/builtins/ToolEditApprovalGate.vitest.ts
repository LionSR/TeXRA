// Test composition imports

// Node imports
import * as assert from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Effect, Exit, Fiber, Layer, Queue } from 'effect';

// Local imports

import { type RequestDecision } from '@texra-ai/worldline/schemas';
import {
  type PluginToolServices,
  undoHunks,
} from '@texra-ai/worldline/plugins';
import { requestToolEditApproval } from '@builtins/approval/toolEditApproval';
import { seedEditedFiles } from '@test/support/runRecordSeeds';
import {
  setTestApprovalPolicy,
  publishTestRunStart,
} from '@test/support/sessionTestUtils';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import {
  FakeHost,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';
import { EditFileTool } from '@builtins/EditTool';

// Local file imports
import {
  autoDecideRequests,
  decideRequest,
} from '@test/agent/progressTestUtils';

/**
 * Every case's start, for the test's scope: a host over a real workspace
 * directory (the edit flow reads the current content through the process
 * filesystem, so a file a case stubs has to exist where the workspace says
 * it does), a session of its own over the host's roots with the policy at
 * `ask`, and a freshly started run whose requests a surface answers with
 * `decide`. A case that must leave a request pending returns null and decides
 * it later with `decideRequest`.
 */
const setUp = (
  decide: () => RequestDecision | null = () => ({ action: 'approve' }),
) =>
  Effect.gen(function* () {
    const host = Context.get(yield* Layer.build(FakeHost.layer()), FakeHost);
    const workspaceRoot = host.path('workspace');
    const api = yield* TestSession.open(host.roots, { answeredFromView: true });
    const session = yield* sessionHandleOf(api);
    const approvalPolicy = (
      policy: Parameters<typeof setTestApprovalPolicy>[0],
    ) =>
      setTestApprovalPolicy(policy).pipe(Effect.provideService(FakeHost, host));
    yield* approvalPolicy('ask');
    const runId = yield* publishTestRunStart(session);
    const decisions = yield* autoDecideRequests(session, decide);

    return {
      workspaceRoot,
      api,
      session,
      runId,
      approvalPolicy,
      // The tool edits the run asked, as the session view listed them.
      openedEdits: () =>
        decisions.opened.filter((event) => event.payload.kind === 'toolEdit'),
      /** Run a tool call with the per-call capabilities a dispatched tool
       *  receives. */
      inRun: <A, E>(effect: Effect.Effect<A, E, PluginToolServices>) =>
        Effect.provide(
          effect,
          nativeToolTestLayer({
            callId: 'write',
            workingDirectory: workspaceRoot,
            run: { runId, session },
          }),
        ),
    };
  });

// Live clock: requests are opened and answered on the session's log.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'Tool edit approval gating',
  (it) => {
    it.effect('edits the first line of a file that starts with a BOM', () =>
      Effect.gen(function* () {
        const { session, runId, workspaceRoot, inRun } = yield* setUp();
        const file = path.join(workspaceRoot, 'bom.tex');
        // The proposal and the approved write read the same bytes: a BOM one
        // of them dropped made line 1 differ, and the edit read as a
        // concurrent change to the line it replaces.
        mkdirSync(workspaceRoot, { recursive: true });
        writeFileSync(file, '\uFEFF\\section{Old}\nbody\n');
        yield* seedEditedFiles(session, runId, ['bom.tex']);

        // A literal edit also preserves every JavaScript replacement pattern.
        const replacement = "$& $' $` $$ $1 a$&b$$c \\sum_{i=1}^{n} $x_i$";
        const result = yield* inRun(
          EditFileTool.call({
            path: 'bom.tex',
            old_str: 'Old',
            new_str: replacement,
          }),
        );

        assert.strictEqual(result.status, 'executed');
        const written = readFileSync(file, 'utf-8');
        assert.strictEqual(written, `\uFEFF\\section{${replacement}}\nbody\n`);
        // The result records the change itself: taken back out of the
        // file as written, it gives the file a diff view shows beside it.
        assert.strictEqual(
          undoHunks(written, result.edits?.[0]?.hunks ?? []),
          '\uFEFF\\section{Old}\nbody\n',
        );
      }),
    );

    it.effect('keeps a late decision from approving a reopened edit', () =>
      Effect.gen(function* () {
        // The same call can ask again. An old window must never approve
        // the next proposal, even on the same path under the same call id.
        const edits = yield* Queue.unbounded<void>();
        const { api, session, runId, inRun, openedEdits } = yield* setUp(() => {
          Queue.offerUnsafe(edits, undefined);
          return null;
        });
        const ask = (proposedContent: string) =>
          Effect.forkChild(
            inRun(
              requestToolEditApproval({
                path: 'draft.txt',
                originalContent: 'alpha\n',
                proposedContent,
              }),
            ),
          );
        const first = yield* ask('first\n');
        yield* Queue.take(edits);
        yield* Fiber.interrupt(first);
        const request = yield* ask('beta\n');
        yield* Queue.take(edits);
        const [earlier, opened] = openedEdits();
        assert.ok(earlier && opened);
        const late = yield* api
          .request({
            kind: 'request.decide',
            runId,
            requestId: earlier.requestId,
            decision: { action: 'approve' },
          })
          .pipe(Effect.exit);
        assert.ok(Exit.isFailure(late));
        const { preview } = yield* api.request({
          kind: 'request.preview',
          runId,
          requestId: opened.requestId,
        });
        assert.strictEqual(preview?.originalContent, 'alpha\n');
        assert.strictEqual(preview?.proposedContent, 'beta\n');
        yield* decideRequest(
          session,
          { runId, requestId: opened.requestId },
          { action: 'reject' },
        );
        assert.strictEqual((yield* Fiber.join(request)).action, 'reject');
      }),
    );
  },
);
