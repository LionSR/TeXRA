// A renderer component's lifetime as one Effect scope: what it sets up and
// every program it runs live in the scope, and disposing the component
// interrupts whatever is still in flight.

// Third-party imports
import { Effect, Exit, FiberSet, Scope, type ManagedRuntime } from 'effect';

/** What {@link componentScope} hands its component. */
export interface ComponentScope<A> {
  /** What `setup` returned, made in the component's scope. */
  readonly value: A;
  /** `program`, with a defect sent to `onError` instead of ending its fiber
   *  unseen: nothing joins the component's fibers. */
  readonly logDefect: (program: Effect.Effect<void>) => Effect.Effect<void>;
  /** Run `program` in the component's scope; the promise resolves when it
   *  ends, however it ends (each program reports its own failures), and at
   *  once after disposal. */
  readonly run: (program: Effect.Effect<void>) => Promise<void>;
  /** Close the scope, interrupting every fiber still running in it. */
  readonly dispose: () => void;
}

/**
 * Open a component's scope on the renderer's one runtime and run `setup` in
 * it. `setup` receives the defect logger, for the fibers it forks itself.
 */
export function componentScope<A>(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  onError: (defect: unknown) => void,
  setup: (
    logDefect: ComponentScope<A>['logDefect'],
  ) => Effect.Effect<A, never, Scope.Scope>,
): ComponentScope<A> {
  let disposed = false;
  const logDefect = (program: Effect.Effect<void>): Effect.Effect<void> =>
    Effect.catchDefect(program, (defect) => Effect.sync(() => onError(defect)));
  const scope = Scope.makeUnsafe();
  const { value, runIn } = runtime.runSync(
    Effect.gen(function* () {
      return {
        value: yield* setup(logDefect),
        runIn: yield* FiberSet.makeRuntimePromise<never, void, never>(),
      };
    }).pipe(Scope.provide(scope)),
  );
  return {
    value,
    logDefect,
    run: (program) =>
      disposed
        ? Promise.resolve()
        : runIn(logDefect(program)).catch(() => undefined),
    dispose: () => {
      disposed = true;
      runtime.runFork(Scope.close(scope, Exit.void));
    },
  };
}
