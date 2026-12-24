// The code sandbox worker entry. One worker runs one script, off the host
// thread (`workerThreads.ts`). Every host bundles this file as text and starts
// it with `eval: true` (see `scripts/code-sandbox-worker.mjs`), so no host
// resolves a worker path.

import { workerData } from 'node:worker_threads';

import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeWorkerRunner from '@effect/platform-node/NodeWorkerRunner';
import { Deferred, Effect, Result, Schema } from 'effect';
import { WorkerRunnerPlatform } from 'effect/workers/WorkerRunner';

import {
  ResultMessageSchema,
  type StepReportWire,
  WorkerInputSchema,
} from './protocol';
import { openRealm } from './realm';
import { SandboxUnavailable } from './scriptThread';

const program = Effect.gen(function* () {
  const { script, heapBytes, wasm, interrupt } =
    yield* Schema.decodeUnknownEffect(WorkerInputSchema)(workerData);
  const interrupted = new Int32Array(interrupt);
  const realm = yield* openRealm(script, {
    wasm,
    heapBytes,
    now: () => performance.now(),
    stopped: () => Atomics.load(interrupted, 0) !== 0,
  });
  const runner = yield* (yield* WorkerRunnerPlatform).start<
    StepReportWire,
    unknown
  >();
  // A host message that fails its decode ends the worker, which the host
  // sees as the sandbox going away.
  const fatal = yield* Deferred.make<never, SandboxUnavailable>();
  yield* runner.send(0, realm.begin());
  yield* Effect.raceFirst(
    runner.run((_port, raw) => {
      const message = Schema.decodeUnknownResult(ResultMessageSchema)(raw);
      return Result.isSuccess(message)
        ? runner.send(0, realm.deliver(message.success))
        : Deferred.fail(
            fatal,
            new SandboxUnavailable({
              cause: new Error(
                `Code sandbox worker received a malformed message: ${message.failure.message}`,
              ),
            }),
          );
    }),
    Deferred.await(fatal),
  );
}).pipe(Effect.scoped, Effect.provide(NodeWorkerRunner.layer));

// Worker entry: no process runtime exists in the worker.
NodeRuntime.runMain(program);
