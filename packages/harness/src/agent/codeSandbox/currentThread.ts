/**
 * Scripts on the thread that asks for them, for a runtime with no worker
 * threads. Between its steps a script holds nothing up. A step holds the
 * thread until the guest waits, ends or has used its CPU budget.
 */
import { Effect, Layer } from 'effect';

import { cachedOnSuccess } from '@utils/core/cachedOnSuccess';
import { ensureError } from '@utils/errors/errorMessage';

import { readReport, SandboxUnavailable, ScriptThread } from './scriptThread';

/** Half of what a script gets on a thread of its own: a Cloudflare isolate
 *  has 128 MB for everything in it. */
const HEAP_BYTES = 32 * 1024 * 1024;

/**
 * `quickJs` loads the compiled engine: a Worker may not compile one, so it
 * takes the module its deployment compiled. Loaded on the first script, with
 * the realm that runs on it.
 */
export const currentThread = (
  quickJs: () => Promise<WebAssembly.Module>,
): Layer.Layer<ScriptThread> =>
  Layer.effect(ScriptThread)(
    Effect.gen(function* () {
      const engine = yield* Effect.tryPromise({
        try: () => Promise.all([import('./realm.js'), quickJs()]),
        catch: (cause) => new SandboxUnavailable({ cause: ensureError(cause) }),
      }).pipe(cachedOnSuccess);
      return ScriptThread.of({
        heapBytes: HEAP_BYTES,
        open: Effect.fn('currentThread.open')(function* (script) {
          const [{ openRealm }, wasm] = yield* engine;
          // Cloudflare stops the clock while code runs, so the budget is
          // counted by the engine's own checks, each as one millisecond.
          // Where they were measured, 30 000 of them took from 1 to 13
          // seconds, inside the 30 that Cloudflare gives an event.
          let checks = 0;
          const realm = yield* openRealm(script, {
            wasm,
            heapBytes: HEAP_BYTES,
            now: () => (checks += 1),
            // No one else runs during a step to ask for it.
            stopped: () => false,
          });
          return {
            begin: Effect.suspend(() => readReport(realm.begin())),
            deliver: (result) =>
              Effect.suspend(() => readReport(realm.deliver(result))),
          };
        }),
      });
    }),
  );
