/**
 * Scripts on Node worker threads, one for each script: a guest loop that
 * never yields holds its worker and not the extension host or the TUI, and
 * the host can stop it in the middle of a step.
 */
import { Worker as WorkerThread } from 'node:worker_threads';

import * as NodeWorker from '@effect/platform-node/NodeWorker';
import { Effect, Layer, Queue } from 'effect';
import * as Worker from 'effect/workers/Worker';

import { cachedOnSuccess } from '@utils/core/cachedOnSuccess';
import { ensureError } from '@utils/errors/errorMessage';

import type { ResultMessage, StepReport, WorkerInput } from './protocol';
import { readReport, SandboxUnavailable, ScriptThread } from './scriptThread';

const HEAP_BYTES = 64 * 1024 * 1024;

const make = Effect.gen(function* () {
  const platform = yield* Worker.WorkerPlatform;
  // Loaded and compiled on the first script and shared: a compiled module
  // crosses to each worker without a copy, so a worker never compiles
  // QuickJS itself. A process that runs no script never reads the megabyte
  // the two take. A failure is kept for no time, so the next script tries
  // again.
  const engine = yield* Effect.tryPromise({
    try: async () => {
      const [quickJs, worker] = await Promise.all([
        import('@jitl/quickjs-wasmfile-release-sync/wasm'),
        import('virtual:code-sandbox-worker'),
      ]);
      return {
        wasm: await WebAssembly.compile(Uint8Array.from(quickJs.default)),
        workerSource: worker.default,
      };
    },
    catch: (cause) => new SandboxUnavailable({ cause: ensureError(cause) }),
  }).pipe(cachedOnSuccess);

  return ScriptThread.of({
    heapBytes: HEAP_BYTES,
    open: Effect.fn('workerThreads.open')(function* (script) {
      const { wasm, workerSource } = yield* engine;
      const interrupt = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
      const workerData: WorkerInput = {
        script,
        heapBytes: HEAP_BYTES,
        wasm,
        interrupt,
      };
      // The worker reports once at the start and once per result it is sent,
      // and each report is taken before the next result goes out, so one at
      // most is ever waiting.
      const reports = yield* Queue.bounded<StepReport, SandboxUnavailable>(1);
      const worker = yield* platform.spawn<unknown, ResultMessage>(0).pipe(
        Effect.provideService(
          Worker.Spawner,
          () =>
            new WorkerThread(workerSource, {
              eval: true,
              // Unasked, Node parses the source twice more to tell whether
              // it is TypeScript or a module.
              execArgv: ['--input-type=commonjs'],
              workerData,
            }),
        ),
        Effect.mapError((cause) => new SandboxUnavailable({ cause })),
      );
      // The worker lives as long as this fiber: closing the scope asks it to
      // close and terminates it if it does not.
      yield* worker
        .run((raw) =>
          Effect.flatMap(readReport(raw), (report) =>
            Queue.offer(reports, report),
          ),
        )
        .pipe(
          Effect.catch((error) =>
            Queue.fail(
              reports,
              error._tag === 'SandboxUnavailable'
                ? error
                : new SandboxUnavailable({ cause: error }),
            ),
          ),
          Effect.forkScoped,
        );
      // Runs before the worker closes: preempt guest code that is mid-step,
      // which would otherwise hold the worker past its close request.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => Atomics.store(new Int32Array(interrupt), 0, 1)),
      );
      const report = Queue.take(reports);
      return {
        begin: report,
        deliver: (result) =>
          worker.send(result).pipe(
            Effect.mapError((cause) => new SandboxUnavailable({ cause })),
            Effect.andThen(report),
          ),
      };
    }),
  });
});

export const workerThreads: Layer.Layer<ScriptThread> = Layer.effect(
  ScriptThread,
)(make).pipe(Layer.provide(NodeWorker.layerPlatform));
