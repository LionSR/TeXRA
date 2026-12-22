/**
 * The invoker's retries, over the run history.
 *
 * llm's `ModelError` verdict decides whether an attempt repeats at all, and
 * each call counts its own backoff. Past the budget the turn fails; the
 * attempts and their failures are never written to the run.
 */

// Third-party imports
import {
  Array as Arr,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Queue,
  Random,
  Stream,
} from 'effect';
import { TestClock } from 'effect/testing';
import { layer } from '@effect/vitest';

import { expect } from 'vitest';
import { type Model, ModelError } from '@texra-ai/llm';

// Local imports
import { type RunId } from '@texra-ai/worldline/schemas';
import { ModelInvoker } from '@agent/runtime/ModelInvoker';
import type { InvokeRequest } from '@agent/runtime/run/recordedRequest';
import { appendRow, positionRow } from '@agent/runtime/loop/rows';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  RunHistory,
  type RunCell,
  SessionLog,
} from '@shared/session/runHistory';
import { freshRunState, RUN_STATE_ROW_TYPES } from '@shared/session/runState';
import { publishTestRows, seedRows } from '@test/support/sessionTestUtils';
import {
  agentRunTestLayer,
  scriptedInvokerLayer,
  scriptedModel,
  startedRun,
  textTurn,
  toolCallTurn,
  toolUseLoopLayer,
} from '@test/support/scriptedRunLayers';
import {
  buildTestModelConfig,
  TEST_ORIGIN,
} from '@test/support/modelConfigTestUtils';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { noHttpClientLayer } from '@test/support/fetchTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';

/** A draw at the middle of [0, 1): the backoff's ±20 % jitter scales by
 *  exactly 1, so a resend waits its exact backoff (1 s, doubling). */
const MIDPOINT_RANDOM: Random.Random = {
  nextDoubleUnsafe: () => 0.5,
  nextIntUnsafe: () => 0,
};

const REQUEST: InvokeRequest = {
  system: undefined,
  tools: [],
  toolChoice: 'auto',
};

/** A failure as llm raises it over a provider's reply status. */
const httpError = (message: string, status: number): ModelError =>
  new ModelError({ kind: 'provider-rejection', message, status });

interface InvokerKit {
  readonly runId: RunId;
  /** The run's cell, holding the folded state of the freshly opened run. */
  readonly cell: RunCell;
  /** `ModelInvoker` over this run, with nothing left to provide. */
  readonly layer: Layer.Layer<ModelInvoker | SessionServices>;
}

/**
 * Open an active run the way the tool-use loop does, with its `opening`
 * messages, and the production invoker that writes to it over `model`,
 * bound as `bound` says.
 */
const openRun = Effect.fn('openRun')(function* (
  session: Context.Context<SessionServices>,
  model: Model,
  bound: Partial<BoundModel> = {},
  opening: Parameters<typeof appendRow>[1] = [
    { role: 'user', content: [{ kind: 'text', text: 'go' }] },
  ],
) {
  const runId = yield* startedRun(session);
  yield* publishTestRows(session, [
    { type: 'run.activate', aggregateId: runId },
  ]);
  const cell = yield* Context.get(session, RunHistory).open(runId);
  yield* cell.append([
    appendRow(runId, opening),
    positionRow(runId, freshRunState(0), 'turn.ready'),
  ]);
  const layer = scriptedInvokerLayer.pipe(
    Layer.provideMerge(agentRunTestLayer({ runId, session, model, bound })),
  );
  return { runId, cell, layer } satisfies InvokerKit;
});

/**
 * The case's test clock, which tells the case each delay the invocation
 * starts to wait out: the case advances it by exactly that much.
 */
const observedWaits = Effect.gen(function* () {
  const clock = yield* TestClock.testClockWith(Effect.succeed);
  const waits = yield* Queue.unbounded<number>();
  const observed: Clock.Clock = {
    ...clock,
    sleep: (duration) =>
      Queue.offer(waits, Duration.toMillis(duration)).pipe(
        Effect.andThen(clock.sleep(duration)),
      ),
  };
  return { clock: observed, next: Queue.take(waits) };
});

/** One invocation on an opened run, on `clock` when given. */
const invokeOn = ({ layer, cell }: InvokerKit, clock?: Clock.Clock) =>
  Effect.gen(function* () {
    const invoker = yield* ModelInvoker;
    return yield* invoker.invoke(
      cell,
      (yield* cell.current).accepted ?? REQUEST,
    );
  }).pipe(
    Effect.provide(
      layer.pipe(
        // `invoke`'s debug-object sink writes through the process
        // `FileSystem`; this suite runs on `it.effect`'s own runtime, so the
        // service comes from the Node layer rather than the installed
        // platform.
        Layer.provideMerge(nodePlatformLayer),
        Layer.provideMerge(noHttpClientLayer),
      ),
    ),
    Effect.provideService(Random.Random, MIDPOINT_RANDOM),
    clock === undefined
      ? (effect) => effect
      : Effect.provideService(Clock.Clock, clock),
  );

/** The kinds of the run's `model.message` rows, in commit order. */
const modelMessages = (
  session: Context.Context<SessionServices>,
  runId: RunId,
) =>
  Effect.map(
    Context.get(session, SessionLog).rows(runId, ['model.message']),
    (rows) => rows.map((row) => row.payload),
  );

// Live clock for the session graph and the sessions it opens, as on the
// process runtime; each case brings its own host and test clock.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'ModelInvoker retry',
  (it) => {
    it.layer(Layer.merge(FakeHost.layer({}), TestClock.layer()), {
      buildPerTest: true,
    })((it) => {
      // Failure mode (#14259): media added since the last counted response
      // estimated 0 tokens, so a PDF the window cannot hold was sent, and
      // billed, for the provider to refuse.
      it.effect('refuses, unsent, a PDF the context window cannot hold', () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const stub = scriptedModel([textTurn('read')]);
          const pdf = Buffer.from('%PDF-1.7').toString('base64');

          const kit = yield* openRun(
            session,
            stub.model,
            { config: buildTestModelConfig({ contextWindow: 1_000 }) },
            [
              {
                role: 'user',
                content: [
                  { kind: 'text', text: 'Summarize this.' },
                  {
                    kind: 'document',
                    mimeType: 'application/pdf',
                    base64: pdf,
                  },
                ],
              },
            ],
          );
          const outcome = yield* invokeOn(kit);

          expect(outcome.kind).toBe('failed');
          expect(stub.attempts()).toBe(0);
        }),
      );

      // A reopened subscription turn must not gain another day. Here the
      // provider asks for a retry just before the original day expires.
      it.effect('keeps the original deadline across a resume and a retry', () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const stub = scriptedModel([
            httpError('busy', 503),
            textTurn('late'),
          ]);
          const kit = yield* openRun(session, stub.model, {
            modelId: 'openai/gpt-6.3-astra+persistent',
            route: {
              kind: 'session',
              plan: 'chatgpt-subscription',
              endpoint: 'https://example.test',
              contextWindow: 200_000,
            },
            turnLimitMs: 86_400_000,
            automaticRetries: 1,
          });
          const { runId } = kit;
          const ready = yield* kit.cell.current;
          yield* kit.cell.append([
            positionRow(
              runId,
              { ...ready, turn: ready.turn + 1 },
              'turn.begin',
            ),
          ]);
          const start = (yield* Context.get(session, SessionLog).rows(
            runId,
            RUN_STATE_ROW_TYPES,
          )).at(-1);
          if (start?.type !== 'run.position')
            throw new Error('Missing turn start');
          yield* TestClock.setTime(start.at + 86_399_999);
          const cell = yield* Context.get(session, RunHistory).open(runId);
          const waits = yield* observedWaits;
          const invoked = yield* Effect.forkChild(
            invokeOn({ ...kit, cell }, waits.clock),
          );
          yield* TestClock.adjust(yield* waits.next);
          expect(yield* Fiber.join(invoked)).toMatchObject({
            kind: 'failed',
            error: {
              message: 'The 24-hour persistent reasoning deadline expired.',
            },
          });
          expect(stub.attempts()).toBe(1);
        }),
      );

      // Each automatic resend waits out the route's cooldown, which doubles
      // per failure; the budget spent, the turn fails, and no attempt or
      // failure is left on the run for a resume to read.
      it.effect('stops automatic attempts at the configured limit', () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const stub = scriptedModel([httpError('busy', 503)]);
          const waits = yield* observedWaits;

          const kit = yield* openRun(session, stub.model, {
            automaticRetries: 3,
          });
          const invocation = yield* Effect.forkChild(
            invokeOn(kit, waits.clock),
          );
          for (const backoff of [1000, 2000, 4000]) {
            expect(yield* waits.next).toBe(backoff);
            yield* TestClock.adjust(backoff);
          }
          const outcome = yield* Fiber.join(invocation);

          expect(stub.attempts()).toBe(4);
          expect(outcome).toMatchObject({
            kind: 'failed',
            error: { source: 'model', message: 'busy' },
          });
          expect(
            (yield* modelMessages(session, kit.runId)).map(({ kind }) => kind),
          ).toEqual(['append']);
        }),
      );

      // Reusing the first request's controls writes no new blob. The newest
      // blob would explain the third answer with the second request's limit.
      it.effect('keeps the selected controls with each answer', () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const stub = scriptedModel([textTurn('Done')]);
          const limits = [512, 1024, 512];
          const kit = yield* openRun(session, {
            ...stub.model,
            prepareTurn: (request) =>
              Effect.map(stub.model.prepareTurn(request), (turn) => {
                if (turn.protocol !== 'openai-responses') return turn;
                const maxOutputTokens = Arr.getUnsafe(limits, stub.attempts());
                return {
                  ...turn,
                  controls: { ...turn.controls, maxOutputTokens },
                };
              }),
          });
          for (const [index] of limits.entries()) {
            if (index > 0)
              yield* kit.cell.append([
                appendRow(kit.runId, [
                  { role: 'user', content: [{ kind: 'text', text: 'Again' }] },
                ]),
              ]);
            expect((yield* invokeOn(kit)).kind).toBe('response');
          }
          const state = yield* Context.get(session, RunHistory).load(kit.runId);
          const answers = yield* modelMessages(session, kit.runId);
          expect(
            answers.flatMap((p) =>
              p.kind === 'response' && p.sent
                ? [state?.contents[p.sent.request]]
                : [],
            ),
          ).toMatchObject(
            limits.map((maxOutputTokens) => ({
              controls: { maxOutputTokens },
            })),
          );
        }),
      );

      // An overflow retrieving a billable job used to trigger a summary
      // and a second generation, even with no retries left.
      it.effect('ends the turn when an accepted job reports overflow', () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = yield* startedRun(session);
          const summary = scriptedModel([textTurn('Summary')]);
          let submissions = 0;
          const model: Model = {
            ...summary.model,
            background: {
              submit: () =>
                Effect.sync(() => {
                  submissions += 1;
                  if (submissions === 2)
                    return {
                      kind: 'accepted' as const,
                      operation: {
                        origin: TEST_ORIGIN,
                        providerResponseId: 'resp-accepted',
                      },
                    };
                  return {
                    kind: 'completed' as const,
                    result:
                      submissions === 1
                        ? toolCallTurn([{ id: 'call-1', name: 'probe' }])
                        : textTurn('Replacement'),
                  };
                }),
              observe: () =>
                Stream.fail(
                  new ModelError({
                    kind: 'context-overflow',
                    message: 'Overflow on retrieval',
                  }),
                ),
              cancel: () => Effect.die('No stop requested'),
            },
          };
          const result = yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
            Effect.provide(
              toolUseLoopLayer({
                runId,
                session,
                model,
                bound: { automaticRetries: 0 },
                stopAfterCycle: true,
                tools: {
                  probe: {
                    definition: { name: 'probe', description: '' },
                    call: () =>
                      Effect.succeed({
                        status: 'executed' as const,
                        output: 'done',
                      }),
                  },
                },
              }),
            ),
          );
          expect(result).toMatchObject({
            outcome: 'failed',
            error: { failure: { kind: 'context-overflow' } },
          });
          expect(summary.attempts()).toBe(0);
          expect(submissions).toBe(2);
          expect(
            (yield* modelMessages(session, runId)).slice(-2),
          ).toMatchObject([{ kind: 'accepted' }, { kind: 'retired' }]);
        }),
      );

      // Failure modes: a user stop leaves the remote job billing; a
      // retired operation is re-observed on resume; a process that exits
      // (an interrupt with no stop asked) cancels work a resume should pick
      // back up.
      it.effect(
        'cancels an observed background response on a user stop, never when the process exits',
        () =>
          Effect.gen(function* () {
            const session = yield* isolatedTestSession();
            const operation = {
              origin: TEST_ORIGIN,
              providerResponseId: 'resp-background',
            };
            const scenario = Effect.fn('scenario')(function* (
              stop: 'user' | null,
            ) {
              const calls = { submit: 0, observe: 0, cancel: 0 };
              const observing = yield* Deferred.make<void>();
              const model: Model = {
                ...scriptedModel([]).model,
                background: {
                  submit: () =>
                    Effect.sync(() => {
                      calls.submit += 1;
                      return calls.submit === 1
                        ? {
                            kind: 'accepted' as const,
                            operation,
                          }
                        : {
                            kind: 'completed' as const,
                            result: textTurn('fresh'),
                          };
                    }),
                  observe: () => {
                    calls.observe += 1;
                    return calls.observe === 1
                      ? Stream.fromEffect(
                          Deferred.succeed(observing, undefined),
                        ).pipe(Stream.drain, Stream.concat(Stream.never))
                      : Stream.make({
                          kind: 'completed' as const,
                          result: textTurn('observed'),
                        });
                  },
                  cancel: () =>
                    Effect.sync(() => {
                      calls.cancel += 1;
                    }),
                },
              };
              const kit = yield* openRun(session, model);
              const fiber = yield* Effect.forkChild(invokeOn(kit));
              yield* Deferred.await(observing);
              // The stop's `run.stop` row, committed before the fiber is
              // interrupted, as `RunRegistry.stop` commits it: what the
              // interrupted invocation reads. A process that exits writes
              // none.
              if (stop !== null)
                yield* seedRows(Context.get(session, SessionLog))([
                  {
                    type: 'run.stop',
                    aggregateId: kit.runId,
                    reason: stop,
                  },
                ]);
              yield* Fiber.interrupt(fiber);
              // What a resume reads: whether the stop retired the operation.
              const stopped = (yield* modelMessages(session, kit.runId)).map(
                (payload) => payload.kind,
              );
              const resumed = yield* invokeOn({
                ...kit,
                cell: yield* Context.get(session, RunHistory).open(kit.runId),
              });
              return { calls, stopped, resumed };
            });

            const user = yield* scenario('user');
            expect(user.stopped).toEqual(['append', 'accepted', 'retired']);
            // The resume submits anew instead of observing the cancelled work.
            expect(user.calls).toEqual({ submit: 2, observe: 1, cancel: 1 });
            expect(user.resumed.kind).toBe('response');

            const exited = yield* scenario(null);
            expect(exited.stopped).toEqual(['append', 'accepted']);
            // The resume observes the operation the exit left running.
            expect(exited.calls).toEqual({
              submit: 1,
              observe: 2,
              cancel: 0,
            });
            expect(exited.resumed.kind).toBe('response');
          }),
      );
    });
  },
);
