/**
 * Example 04 — Approval gates (`Session.attach`) and runtime commands (`Session.request`).
 *
 * 1. Defines an approval-gated tool (`requiresApproval: true`).
 * 2. Attaches a `SessionHost` (`session.attach({ approve })`) that inspects
 *    `PendingRequest` and approves the tool call a script makes (the
 *    model is sent `script` alone).
 * 3. Starts an `interactive: true` run, waits for its first cycle to reach
 *    `waiting`, sends a follow-up via
 *    `session.request({ kind: 'followUp.send' })`, waits for the run to wait
 *    again (a new `forkPoint`: the turn that took the follow-up ended), and
 *    stops the interactive run cleanly via
 *    `session.request({ kind: 'run.stop' })`, after which its `result` is
 *    the `cancelled` end it stored.
 */
import { Effect, Layer, Option, Schema, Stream } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  definePlugin,
  executed,
  defineTool,
} from '@texra-ai/worldline/plugins';
import { runViewOf, type PendingRequest } from '@texra-ai/worldline/schemas';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

const publishPreprintTool = defineTool({
  name: 'publish_preprint',
  description: 'Stage a preprint archive for submission.',
  lane: 'barrier',
  requiresApproval: true,
  schema: Schema.Struct({
    target: Schema.String.annotate({ description: 'Archive target name.' }),
  }),
  execute: ({ target }) =>
    Effect.succeed(
      executed(
        JSON.stringify({ target, staged: true }),
        `Staged preprint for ${target}`,
      ),
    ),
});

const preprintPlugin = definePlugin({
  id: 'preprint-tools',
  tools: [publishPreprintTool],
});

const { platform, route } = await makeExampleWorkspace([
  {
    toolCalls: [
      {
        id: 'call_pub_1',
        name: 'script',
        input: {
          code: "return await tools.publish_preprint({ target: 'arXiv' });",
        },
      },
    ],
  },
  { text: 'Preprint staged for arXiv.' },
  { text: 'Tagged release v1.' },
]);

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots);

  const approvedRequests: string[] = [];
  yield* session.attach({
    approve: (request: PendingRequest) =>
      Effect.sync(() => {
        approvedRequests.push(request.payload.kind);
        console.log(
          `[04] approving requestId=${request.requestId} kind=${request.payload.kind}`,
        );
        return { action: 'approve' as const };
      }),
  });

  const run = yield* session.start({
    label: 'release_manager',
    system: 'Stage the preprint when asked.',
    tools: ['publish_preprint'],
    instruction: 'Stage the manuscript for arXiv.',
    model: route.model,
    interactive: true,
    // This run asks before its gated tool: the default policy would let
    // the call through with no request for the handler to answer.
    approval: 'ask',
  });

  // Wait for the first interactive cycle to pause for user input. The run's
  // `forkPoint` is the seq of its newest wait.
  const firstWait = yield* Stream.runHead(
    Stream.filter(
      run.view,
      (view) => runViewOf(view.listing, run.runId)?.standing.kind === 'waiting',
    ),
  );
  const waitedAt = runViewOf(
    Option.getOrThrow(firstWait).listing,
    run.runId,
  )?.forkPoint;
  console.log('[04] cycle 1 status=waiting');

  // Send a follow-up: the live run reads it at once.
  const followUpOutcome = yield* session.request({
    kind: 'followUp.send',
    runId: run.runId,
    text: 'Tag release v1.',
  });
  console.log(`[04] followUp ${followUpOutcome.status}`);

  // Wait for the turn that takes the follow-up to end: the run waits again,
  // at a later seq.
  const secondWait = yield* Stream.runHead(
    Stream.filter(
      run.view,
      (view) => runViewOf(view.listing, run.runId)?.forkPoint !== waitedAt,
    ),
  );
  const answered = runViewOf(Option.getOrThrow(secondWait).listing, run.runId);
  console.log(`[04] followUp answered by turn ${answered?.turn}`);

  // Stop the interactive run cleanly; `run.stop` awaits settlement
  yield* session.request({
    kind: 'run.stop',
    runId: run.runId,
    reason: 'user',
  });
  const finalStatus = runViewOf(session.view.current().listing, run.runId)
    ?.standing.kind;
  // A stopped run has ended: its result is its `cancelled` end.
  const { outcome } = yield* run.result;
  if (outcome !== 'cancelled') {
    throw new Error(
      `Expected the stopped run to end cancelled, got ${outcome}`,
    );
  }
  console.log(
    `[04] stopped: outcome=${outcome} status=${finalStatus} approvals=${approvedRequests.length}`,
  );
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: [...harnessBuiltins, preprintPlugin],
      client: EXAMPLE_CLIENT,
    }).pipe(Layer.provideMerge(route.transport)),
  ),
);

await Effect.runPromise(program);
