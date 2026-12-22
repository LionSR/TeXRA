/**
 * Example 12 — `/model` and `/compact` on a run that was just resumed.
 *
 * A model switch (`run.model`) and a compaction (`run.compact`) asked of a
 * run held here are held in its loop's memory and answered at once, not
 * when the run ends. A switch for a run nobody runs here is written as its
 * `run.config`, which its next resume binds; a compaction needs the run
 * held.
 *
 * 1. Starts an interactive run in a persistent session, lets it wait for
 *    input, and closes the session.
 * 2. Reopens the store. Before the resume, `run.model` answers `done`: the
 *    run's configuration now names that model, which the resume binds.
 * 3. Resumes the run and, as soon as the handle is back, switches its model
 *    again and asks for a compaction. Both are answered while the run is
 *    still live with no end, and the waiting run takes the switch at once.
 * 4. Sends a message. The second model wrote the compaction's summary, the
 *    conversation after it holds the summary instead of the earlier turns,
 *    and the message's turn is requested once, from the second model.
 * 5. Switches the model while a turn streams, and stops the run before the
 *    loop makes another call: the run's configuration names that model.
 */
import { Effect, Layer, Option, Stream } from 'effect';
import { Sessions, type LocalSession } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { runViewOf, type RunId } from '@texra-ai/worldline/schemas';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

/** The model switched to while nobody runs the run, then while it waits. */
const QUEUED = 'anthropic/claude-haiku-5-5';
const SWITCHED = 'anthropic/claude-opus-5-6';
const SUMMARY = 'So far: a three-step outline of the proof.';

const { platform, requests, route } = await makeExampleWorkspace([
  { expect: 'Outline the proof.', text: 'Outlined the proof in three steps.' },
  // The compaction's summary, asked of the model the run switched to.
  { text: SUMMARY },
  // The turn a `/compact` is, over the summary alone.
  { expect: SUMMARY, text: 'Compacted.' },
  { expect: 'Fill in step 2.', text: 'Filled in step 2.' },
  // Never answered: the run is stopped while it waits on the model.
  { expect: 'Fill in step 3.', after: new Promise(() => {}) },
]);

const inSession = <A, E>(
  use: (session: LocalSession) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const session = yield* (yield* Sessions).open(platform.roots, {
        persistent: true,
      });
      return yield* use(session);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Sessions.layer({
          platform,
          plugins: harnessBuiltins,
          client: EXAMPLE_CLIENT,
        }).pipe(Layer.provideMerge(route.transport)),
      ),
    ),
  );

/** The view once the run waits for input with `turn` turns behind it. */
const waitsAtTurn = (session: LocalSession, runId: RunId, turn: number) =>
  Stream.runHead(
    Stream.filter(session.view.listingsFor([runId]), (view) => {
      const run = runViewOf(view, runId);
      return run?.standing.kind === 'waiting' && (run.turn ?? 0) >= turn;
    }),
  ).pipe(Effect.map(Option.getOrThrow), Effect.timeout('10 seconds'));

const runId = await inSession((session) =>
  Effect.gen(function* () {
    const run = yield* session.start({
      label: 'proof_writer',
      system: 'Write what is asked, briefly.',
      tools: [],
      instruction: 'Outline the proof.',
      model: route.model,
      interactive: true,
    });
    yield* waitsAtTurn(session, run.runId, 1);
    return run.runId;
  }),
);

await inSession((session) =>
  Effect.gen(function* () {
    // 2. Nobody runs it here yet: the switch is its `run.config`.
    const queued = yield* session.request({
      kind: 'run.model',
      runId,
      model: QUEUED,
    });
    const stored = runViewOf(session.view.current().listing, runId)?.model;
    if (queued.kind !== 'done' || stored !== QUEUED)
      throw new Error(
        `run.model before the resume: ${JSON.stringify({ queued, stored })}`,
      );
    console.log(
      `[12] before the resume: run.model answered ${queued.kind}; the run's configuration names ${stored}`,
    );

    // 3. Asked the moment the resume hands the run back.
    const resumed = yield* session.resume(runId, { interactive: true });
    const switched = yield* session
      .request({ kind: 'run.model', runId, model: SWITCHED })
      .pipe(Effect.timeout('5 seconds'));
    const compacted = yield* session
      .request({ kind: 'run.compact', runId })
      .pipe(Effect.result, Effect.timeout('5 seconds'));
    const live = runViewOf(session.view.current().listing, runId);
    if (session.held(runId) === undefined || live?.standing.kind === 'ended')
      throw new Error(
        `the controls were answered by the run's end: ${JSON.stringify(live?.standing)}`,
      );
    console.log(
      `[12] after it: run.model answered ${switched.kind}, run.compact ${compacted._tag === 'Success' ? `answered ${compacted.success.kind}` : `refused (${compacted.failure._tag}: ${'reason' in compacted.failure ? compacted.failure.reason : ''})`}; the run is live`,
    );

    // 4. The next turn is the switched model's.
    yield* session.request({
      kind: 'followUp.send',
      runId,
      text: 'Fill in step 2.',
    });
    yield* waitsAtTurn(session, runId, 3);
    yield* session.drained;
    const models = requests.map((request) => request.model);
    // The turn a `/compact` is: the summary stands in for the earlier turns.
    const compact = JSON.stringify(requests[2]);
    const viewed = runViewOf(session.view.current().listing, runId)?.model;
    if (
      models.join() !==
        'claude-sonnet-5-6,claude-opus-5-6,claude-opus-5-6,claude-opus-5-6' ||
      viewed !== SWITCHED ||
      !compact.includes(SUMMARY) ||
      compact.includes('Outlined the proof in three steps.')
    )
      throw new Error(
        `the controls did not take: ${JSON.stringify({ models, viewed, compact })}`,
      );
    console.log(
      `[12] compacted to the summary, and the message's turn was requested from ${models.at(-1)}; ${requests.length} model requests in all`,
    );

    // 5. The loop calls no model after this switch: the run's end keeps it.
    yield* session.request({
      kind: 'followUp.send',
      runId,
      text: 'Fill in step 3.',
    });
    while (requests.length < 5) yield* Effect.sleep('10 millis');
    yield* session.request({ kind: 'run.model', runId, model: QUEUED });
    yield* session.request({ kind: 'run.stop', runId, reason: 'user' });
    const end = yield* resumed.result.pipe(Effect.timeout('10 seconds'));
    yield* session.drained;
    const kept = runViewOf(session.view.current().listing, runId)?.model;
    if (end.outcome !== 'cancelled' || kept !== QUEUED)
      throw new Error(`the stopped run: ${JSON.stringify({ end, kept })}`);
    console.log(
      `[12] stopped before the switch was taken; the run's configuration names ${kept}`,
    );
  }),
);
