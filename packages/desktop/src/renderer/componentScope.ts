// A renderer component's lifetime as one Effect scope.

// Third-party imports
import { Effect, Exit, FiberSet, Scope, type ManagedRuntime } from 'effect';

/** Open a component's scope on the renderer's one runtime and run `setup`,
 *  which makes `value`, in it. */
export function componentScope<A>(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  onError: (defect: unknown) => void,
  setup: Effect.Effect<A, never, Scope.Scope>,
) {
  let disposed = false;
  /** `program`, with a defect sent to `onError` instead of ending its fiber
   *  unseen: nothing joins the component's fibers. */
  const logDefect = (program: Effect.Effect<void>): Effect.Effect<void> =>
    Effect.catchDefect(program, (defect) => Effect.sync(() => onError(defect)));
  const scope = Scope.makeUnsafe();
  const { value, runIn } = runtime.runSync(
    Effect.gen(function* () {
      return {
        value: yield* setup,
        runIn: yield* FiberSet.makeRuntimePromise<never, void, never>(),
      };
    }).pipe(Scope.provide(scope)),
  );
  return {
    value,
    logDefect,
    /** Run `program` in the component's scope. The promise resolves however
     *  it ends, and at once after disposal. */
    run: (program: Effect.Effect<void>): Promise<void> =>
      disposed
        ? Promise.resolve()
        : runIn(logDefect(program)).catch(() => undefined),
    /** Close the scope, interrupting every fiber still running in it. */
    dispose: (): void => {
      disposed = true;
      runtime.runFork(Scope.close(scope, Exit.void));
    },
  };
}
