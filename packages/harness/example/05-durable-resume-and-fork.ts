/**
 * Example 05 — SQLite persistence, run records, forking (`run.fork`), and `session.resume`.
 *
 * 1. Opens a persistent SQLite session (`{ persistent: true }`).
 * 2. Starts an interactive run (`run1`) that completes its first cycle and
 *    stops it so its checkpoint sits in SQLite.
 * 3. Inspects `session.listRuns()` and `session.records.readConversation(run1.runId)`.
 * 4. Forks the conversation (`session.request({ kind: 'run.fork' })`) into a
 *    new run id, resumes the fork (`session.resume`), sends a follow-up on the
 *    fork, and verifies that both branches are persisted independently.
 * 5. Resumes `run1` and, while that resumed run is live, reads the events of
 *    the first `run1` handle again: they are its own activation's, and the
 *    read ends without waiting for the resumed one.
 */
import { Effect, Layer, Option, Stream } from 'effect';
import { runViewOf } from '@texra-ai/worldline/schemas';
import { responseText, Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

const { platform, route } = await makeExampleWorkspace([
  { text: 'Drafted section 1 with an informal proof sketch.' },
  { text: 'Rewrote section 1 with Lemma 1 and a formal proof.' },
]);

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots, { persistent: true });

  const run1 = yield* session.start({
    label: 'section_drafter',
    system: 'Draft the requested section concisely.',
    tools: ['read_file'],
    instruction: 'Draft section 1.',
    model: route.model,
    interactive: true,
  });

  // Wait for turn 1 to settle at `waiting` so `forkPoint` is recorded
  yield* Stream.runHead(
    Stream.filter(
      run1.view,
      (view) =>
        runViewOf(view.listing, run1.runId)?.standing.kind === 'waiting',
    ),
  );

  // A read of a run's events reads them back from the session: this one
  // while run1 waits for its next message.
  const drafted = yield* Stream.runHead(run1.events.pipe(responseText));
  console.log('[05] run1 drafted:', Option.getOrThrow(drafted));

  // Fork the conversation at its settled point
  const { runId: forkedRunId } = yield* session.request({
    kind: 'run.fork',
    runId: run1.runId,
  });
  console.log(`[05] forked ${run1.runId} -> ${forkedRunId}`);

  // Stop the original run (`run.stop` awaits settlement)
  yield* session.request({
    kind: 'run.stop',
    runId: run1.runId,
    reason: 'user',
  });

  // Send a follow-up to the forked run; sending to a stopped interactive run
  // resumes it from its committed history in SQLite. The turn it starts has
  // ended once the fork waits again: its `forkPoint`, the seq of its newest
  // wait, moves on.
  yield* session.drained;
  const forkedAt = runViewOf(
    session.view.current().listing,
    forkedRunId,
  )?.forkPoint;
  const sendOutcome = yield* session.request({
    kind: 'followUp.send',
    runId: forkedRunId,
    text: 'Replace the sketch with Lemma 1 and a formal proof.',
  });
  console.log('[05] fork followUp:', sendOutcome.status);
  yield* Stream.runHead(
    Stream.filter(session.view.listingsFor([forkedRunId]), (view) => {
      const fork = runViewOf(view, forkedRunId);
      return fork?.standing.kind === 'waiting' && fork.forkPoint !== forkedAt;
    }),
  );

  yield* session.request({
    kind: 'run.stop',
    runId: forkedRunId,
    reason: 'user',
  });
  // Resume the stopped `run1`: a new activation of the same run id, live
  // and waiting for its next message.
  const resumed = yield* session.resume(run1.runId);
  yield* Stream.runHead(
    Stream.filter(
      resumed.view,
      (view) =>
        runViewOf(view.listing, run1.runId)?.standing.kind === 'waiting',
    ),
  );
  // The first handle still reads its own activation, and its read ends
  // while the resumed one is running, with that activation's stored end.
  const reread = yield* Stream.runCollect(run1.events.pipe(responseText));
  const firstText = [...reread].join('');
  if (firstText !== 'Drafted section 1 with an informal proof sketch.')
    throw new Error(`run1's first activation replayed: ${firstText}`);
  console.log(`[05] first activation reread: ${firstText}`);
  yield* session.request({
    kind: 'run.stop',
    runId: resumed.runId,
    reason: 'user',
  });
  yield* session.drained;

  const listed = yield* session.listRuns();
  const originalConversation = yield* session.records.readConversation(
    run1.runId,
  );
  const forkedConversation =
    yield* session.records.readConversation(forkedRunId);
  console.log(
    `[05] persisted runs=${listed.length} originalNodes=${originalConversation.length} forkedNodes=${forkedConversation.length}`,
  );
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: EXAMPLE_CLIENT,
    }).pipe(Layer.provideMerge(route.transport)),
  ),
);

await Effect.runPromise(program);
