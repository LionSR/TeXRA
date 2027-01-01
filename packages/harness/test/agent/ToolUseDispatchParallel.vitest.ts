/**
 * The dispatch guarantees the loop must keep: barrier segmentation, the
 * parallel-safe concurrency window, duplicate fan-out without repeated
 * effects, the terminal-result stop, and the deliberate absence of
 * fail-fast sibling interruption. Each case runs the tool-use loop over a
 * scripted model whose first turn calls the tools; settlements are read
 * off the run history the dispatch did or did not commit to.
 */

// Third-party imports
import { Context, Deferred, Effect, Layer } from 'effect';
import { layer } from '@effect/vitest';

import { expect } from 'vitest';

// Local imports
import { type RunId } from '@texra-ai/worldline/schemas';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import type { PluginToolServices } from '@tools/toolServices';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionLog } from '@shared/session/runHistory';
import {
  scriptedModel,
  startedRun,
  textTurn,
  toolCallTurn,
  toolUseLoopLayer,
} from '@test/support/scriptedRunLayers';

import { nodePlatformLayer } from '@test/support/fsTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';
import { ScriptTool } from '@builtins/codemode/ScriptTool';

import { type ITool, type ToolResult } from '@texra-ai/worldline/plugins';

/** A tool as the step's registry holds it. */
type StepTool = ITool<Error, PluginToolServices>;

interface DispatchProbe {
  events: string[];
  inFlight: number;
  maxInFlight: number;
}

const newProbe = (): DispatchProbe => ({
  events: [],
  inFlight: 0,
  maxInFlight: 0,
});

/** A tool that records its start and end on `probe` and holds on `hold`
 *  between them. */
const probeTool = (
  probe: DispatchProbe,
  name: string,
  hold: Effect.Effect<void>,
  lane?: StepTool['lane'],
): StepTool => ({
  definition: { name, description: name, parameters: {} },
  lane,
  call: Effect.fn(function* (input: unknown): Effect.fn.Return<ToolResult> {
    const tag = `${name}:${JSON.stringify(input)}`;
    probe.events.push(`start ${tag}`);
    probe.inFlight += 1;
    probe.maxInFlight = Math.max(probe.maxInFlight, probe.inFlight);
    yield* hold;
    probe.inFlight -= 1;
    probe.events.push(`end ${tag}`);
    return { status: 'executed', output: `${tag} ok` };
  }),
});

type Call = Parameters<typeof toolCallTurn>[0][number];

/**
 * A headless run of the tool-use loop whose first turn makes `calls`
 * against `tools`, and whose second ends the run.
 */
const runLoop = (
  session: Context.Context<SessionServices>,
  runId: RunId,
  tools: Record<string, StepTool>,
  calls: readonly Call[],
) =>
  Effect.flatMap(openToolUse(), runToolUse).pipe(
    Effect.provide(
      toolUseLoopLayer({
        runId,
        session,
        tools,
        model: scriptedModel([toolCallTurn(calls), textTurn('done')]).model,
        stopAfterCycle: true,
      }).pipe(
        // The invoker's debug-object sink writes through the process
        // `FileSystem`.
        Layer.provideMerge(nodePlatformLayer),
      ),
    ),
  );

/** A fresh session and a started run on it. */
const openRun = Effect.gen(function* () {
  const session = yield* isolatedTestSession();
  return { session, runId: yield* startedRun(session) };
});

/** The run's tool results, in commit order. */
const committedResults = (
  session: Context.Context<SessionServices>,
  runId: RunId,
) =>
  Effect.gen(function* () {
    const log = Context.get(session, SessionLog);
    yield* log.drained;
    return (yield* log.rows(runId, ['tool.result'])).map((row) => row.payload);
  });

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'tool-use dispatch',
  (it) => {
    it.layer(FakeHost.layer({ workspaceRoot: '/workspace' }), {
      buildPerTest: true,
    })((it) => {
      // Failure mode: the guest ends (here it throws) while a call it issued is
      // still running. The sandbox interrupts that call, and nothing wrote its
      // result, so its intent and card stayed open forever and a resumed parent
      // counted the child it had launched as still owned.
      it.effect(
        'settles a call its script issued and never awaited, before the script result',
        () =>
          Effect.gen(function* () {
            // `slow` never settles on its own; `fast` settles once `slow`
            // has started, so the guest ends while `slow` has its rows and no
            // result.
            const slowStarted = yield* Deferred.make<void>();
            const probe = newProbe();
            const { session, runId } = yield* openRun;
            yield* runLoop(
              session,
              runId,
              {
                // cast: the built-in's services are the dispatch's.
                script: ScriptTool as unknown as StepTool,
                slow: probeTool(
                  probe,
                  'slow',
                  Deferred.succeed(slowStarted, undefined).pipe(
                    Effect.andThen(Effect.never),
                  ),
                  'parallel',
                ),
                fast: probeTool(
                  probe,
                  'fast',
                  Deferred.await(slowStarted),
                  'parallel',
                ),
              },
              [
                {
                  id: 'c1',
                  name: 'script',
                  input: {
                    code: 'const pending = tools.slow({}); await tools.fast({}); throw new Error("the guest gave up");',
                  },
                },
              ],
            );

            const results = yield* committedResults(session, runId);
            const nested = results.findIndex((r) => r.callId === 'c1/0');
            const own = results.findIndex((r) => r.callId === 'c1');
            expect(results[nested]?.skipped).toBe(true);
            const skipped = results[nested]?.result;
            // It had started, so the reason carries the unknown-outcome
            // warning.
            expect(skipped?.status === 'error' && skipped.error).toContain(
              'Its outcome is unknown',
            );
            // Committed before the script's own result.
            expect(nested).toBeLessThan(own);
          }),
      );

      it.effect('treats non-safe tools as ordering barriers', () =>
        Effect.gen(function* () {
          const probe = newProbe();
          // The first read holds until the write starts, or for the window a
          // dispatch that ran the write beside it has to start it. No row marks
          // a write that is waiting, and the call's prelude does real I/O, so
          // a live window, not a latch or the test clock, bounds the wait.
          const writeStarted = yield* Deferred.make<void>();
          const { session, runId } = yield* openRun;
          yield* runLoop(
            session,
            runId,
            {
              read_file: probeTool(
                probe,
                'read_file',
                Deferred.await(writeStarted).pipe(
                  Effect.timeoutOrElse({
                    duration: '200 millis',
                    orElse: () => Effect.void,
                  }),
                ),
                'parallel',
              ),
              write_file: probeTool(
                probe,
                'write_file',
                Deferred.succeed(writeStarted, undefined),
              ),
            },
            [
              { id: 'c1', name: 'read_file', input: { n: 1 } },
              { id: 'c2', name: 'write_file', input: { n: 2 } },
              { id: 'c3', name: 'read_file', input: { n: 3 } },
            ],
          );

          expect(probe.maxInFlight).toBe(1);
          expect(probe.events).toEqual([
            'start read_file:{"n":1}',
            'end read_file:{"n":1}',
            'start write_file:{"n":2}',
            'end write_file:{"n":2}',
            'start read_file:{"n":3}',
            'end read_file:{"n":3}',
          ]);
        }),
      );
    });
  },
);
