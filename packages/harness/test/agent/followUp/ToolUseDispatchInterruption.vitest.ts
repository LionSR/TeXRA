// Third-party imports
import { join } from 'node:path';

import { layer } from '@effect/vitest';
import { Deferred, Effect, Fiber, Context } from 'effect';
import { assert, expect, vi } from 'vitest';

// Local imports
import { generateRunId, type RunId } from '@texra-ai/worldline/schemas';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import { RunHistory } from '@shared/session/runHistory';
import {
  finishedCallIds,
  scriptedModel,
  textTurn,
  toolCallTurn,
  toolUseLoopLayer,
  type ScriptedRunInit,
} from '@test/support/scriptedRunLayers';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import {
  crashAt,
  persistentTestSession,
  readStoreSnapshot,
  storedRows,
} from '@test/support/storeFaults';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';
import type { ITool } from '@texra-ai/worldline/plugins';

import type { Model, TurnResult } from '@texra-ai/llm';

// ---------------------------------------------------------------------------
// The loop harness: the run's own services over a real session run history, with
// a scripted `Model` under the production invoker, which writes the rows, so the fold, the resume rules and dispatch all run against
// the durable facts a live turn leaves behind.
// ---------------------------------------------------------------------------

interface HarnessInit extends Omit<ScriptedRunInit, 'model'> {
  readonly tools: Record<string, ITool>;
  readonly turns: readonly TurnResult[];
  /** The model to serve, when the case counts its attempts. */
  readonly model?: Model;
}

const loopLayer = (init: HarnessInit) =>
  toolUseLoopLayer({
    ...init,
    model: init.model ?? scriptedModel(init.turns).model,
  });

/** A barrier tool whose call never settles, so a stop catches it in flight. */
function blockingTool(name: string) {
  const started = Deferred.makeUnsafe<void>();
  const call = vi.fn(() =>
    Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
  );

  const tool: ITool = { call, definition: { name, description: '' } };
  return { call, started: Deferred.await(started), tool };
}

/** The commit of the run's delivering `append`: its tool results. */
const deliveryCommit = (storage: string, runId: RunId) =>
  Effect.map(storedRows(storage, runId), (rows) => {
    const delivery = rows.find(
      (row) =>
        row.type === 'model.message' &&
        row.payload.kind === 'append' &&
        row.payload.sourceResponse != null,
    );
    assert(delivery !== undefined);
    return delivery.commit;
  });

function executedTool(name: string) {
  const call = vi.fn(() =>
    Effect.succeed({ status: 'executed' as const, output: `${name} done` }),
  );
  const tool: ITool = { call, definition: { name, description: '' } };
  return { call, tool };
}

/**
 * Regression cover for https://github.com/LionSR/TeXRA/issues/7163.
 *
 * An assistant turn persisted with N tool_use blocks and fewer than N
 * tool_result entries is unresumable: providers with strict pairing (and
 * OpenAI's response chaining) refuse the next request. The
 * run history defends it by construction: a response that requested tools enters
 * the conversation only through the delivering `append`, which carries the
 * complete tool group, so an interrupt mid-dispatch leaves no assistant tool
 * turn in history at all and the settled calls stay row facts. Resume settles
 * what is left and delivers the group once.
 */
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'tool dispatch interrupted mid-turn',
  (it) => {
    it.effect(
      'leaves no half-delivered tool turn in history, and resume pairs every call',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession({ emit: () => {} });
          const runId = yield* publishTestRunStart(session);
          const toolA = executedTool('toolA');
          const toolB = blockingTool('toolB');
          const toolC = executedTool('toolC');
          const tools = {
            toolA: toolA.tool,
            toolB: toolB.tool,
            toolC: toolC.tool,
          };

          const fiber = yield* Effect.forkDetach(
            Effect.flatMap(openToolUse(), runToolUse).pipe(
              Effect.provide(
                loopLayer({
                  runId,
                  session,
                  tools,
                  turns: [
                    toolCallTurn([
                      { id: 'call-a', name: 'toolA' },
                      { id: 'call-b', name: 'toolB' },
                      { id: 'call-c', name: 'toolC' },
                    ]),
                  ],
                  stopAfterCycle: true,
                }),
              ),
            ),
          );
          yield* toolB.started;
          yield* Fiber.interrupt(fiber);

          // call-a settled before the stop, call-b was in flight, call-c is a
          // later barrier that never started.
          const interrupted = yield* Context.get(session, RunHistory)
            .load(runId)
            .pipe(Effect.orDie);
          // No assistant tool turn and no tool group: the paid response is
          // pending, with the one call that settled recorded against it.
          expect(interrupted?.messages.map((message) => message.role)).toEqual([
            'user',
          ]);
          expect(finishedCallIds(interrupted)).toEqual(['call-a']);

          const resumed = yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
            Effect.provide(
              loopLayer({
                runId,
                resume: true,
                session,
                tools,
                turns: [textTurn('All three calls are accounted for.')],
                stopAfterCycle: true,
              }),
            ),
          );
          expect(resumed.outcome).toBe('completed');

          expect(toolA.call).toHaveBeenCalledTimes(1);
          // The call whose body started is not re-run blind: it settles as
          // outcome unknown, and the model decides from that.
          expect(toolB.call).toHaveBeenCalledTimes(1);
          // The call that never started is not run blind: the model is told
          // so and decides whether to retry it.
          expect(toolC.call).not.toHaveBeenCalled();

          const delivered = yield* Context.get(session, RunHistory)
            .load(runId)
            .pipe(Effect.orDie);
          const group = delivered?.messages.find(
            (message) => message.role === 'tool',
          );
          // Every requested call is paired exactly once, in call order.
          expect(group?.role === 'tool' ? group.results.length : 0).toBe(3);
          expect(
            group?.role === 'tool' ? JSON.stringify(group.results[1]) : '',
          ).toContain('Its outcome is unknown');
          expect(delivered?.pendingResponse).toBeNull();
        }),
    );

    /**
     * Failure mode: a tool that waited for a fiber something else interrupted
     * reads as the run's own stop, which nobody asked for.
     */
    it.effect('a call whose own work was interrupted fails alone', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession({ emit: () => {} });
        const runId = yield* publishTestRunStart(session);
        const waits: ITool = {
          call: () =>
            Effect.gen(function* () {
              const work = yield* Effect.forkChild(Effect.never);
              yield* Fiber.interrupt(work);
              return yield* Fiber.join(work);
            }),
          definition: { name: 'waits', description: '' },
        };
        const { model, attempts } = scriptedModel([
          toolCallTurn([{ id: 'call-1', name: 'waits' }]),
          textTurn('That call failed.'),
        ]);
        const { outcome } = yield* Effect.flatMap(
          openToolUse(),
          runToolUse,
        ).pipe(
          Effect.provide(
            loopLayer({
              runId,
              session,
              tools: { waits },
              turns: [],
              model,
              stopAfterCycle: true,
            }),
          ),
        );
        expect(outcome).toBe('completed');
        expect(attempts()).toBe(2);
      }),
    );

    /**
     * Failure mode: a crash after the `append` that delivers a turn-ending
     * result (`submit_output`'s) and before the turn's end is recorded
     * resumes into the turn and pays for one more model request.
     */
    it.effect(
      'a turn its delivered results ended stays ended across a crash before its end is recorded',
      () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const clean = join(roots.storage, 'clean');
          const runId = generateRunId();
          const tools: Record<string, ITool> = {
            finish: {
              call: () =>
                Effect.succeed({
                  status: 'executed' as const,
                  output: 'submitted',
                  endTurn: true,
                }),
              definition: { name: 'finish', description: '' },
            },
          };
          const committed = join(roots.storage, 'committed.db');
          const delivered = yield* Effect.scoped(
            Effect.gen(function* () {
              const session = yield* persistentTestSession({
                ...roots,
                storage: clean,
              });
              yield* publishTestRunStart(session, runId);
              const done = yield* Effect.flatMap(
                openToolUse(),
                runToolUse,
              ).pipe(
                Effect.provide(
                  loopLayer({
                    runId,
                    session,
                    tools,
                    turns: [toolCallTurn([{ id: 'call-1', name: 'finish' }])],
                    stopAfterCycle: true,
                  }),
                ),
              );
              expect(done.outcome).toBe('completed');
              readStoreSnapshot(clean, (db) =>
                db.exec(`VACUUM INTO '${committed}'`),
              );
              return yield* deliveryCommit(clean, runId);
            }),
          );

          // The process died once the results were delivered.
          const cut = join(roots.storage, 'cut');
          crashAt(committed, cut, delivered);
          const session = yield* persistentTestSession({
            ...roots,
            storage: cut,
          });
          const model = scriptedModel([textTurn('Asked again.')]);
          const resumed = yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
            Effect.provide(
              loopLayer({
                runId,
                resume: true,
                session,
                tools,
                turns: [],
                model: model.model,
                stopAfterCycle: true,
              }),
            ),
          );
          expect(resumed.outcome).toBe('completed');
          expect(model.attempts()).toBe(0);
        }),
    );
  },
);
