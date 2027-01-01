/**
 * The order the calls of one response, or of one script, run in, decided from
 * their lanes. A call takes its place in issue order (`seq`), whatever order
 * its fiber arrives in. A barrier waits for every call placed before it and
 * holds back every call after it; a parallel or own call waits for the last
 * barrier only; parallel calls share a window of {@link
 * MAX_PARALLEL_TOOL_CALLS}, own calls take none. What waits on a call that does
 * not finish waits until the response's dispatch or the script is interrupted.
 */
import { Deferred, Effect, Exit, Semaphore } from 'effect';

import type { DispatchFacts } from '@shared/schemas';

/** Max concurrently executing parallel tool calls. */
export const MAX_PARALLEL_TOOL_CALLS = 4;

type Lane = DispatchFacts['lane'];

/** The lanes of one response's or one script's calls. */
export const callLanes = Effect.gen(function* () {
  const places: Deferred.Deferred<void>[] = [];
  const place = (seq: number) => (places[seq] ??= Deferred.makeUnsafe<void>());
  // The last barrier placed, how many calls it and those before it are,
  // and the calls placed since.
  let barrier: Deferred.Deferred<void> | undefined;
  let throughBarrier = 0;
  let since: Deferred.Deferred<void>[] = [];
  const window = yield* Semaphore.make(MAX_PARALLEL_TOOL_CALLS);
  /** Take `seq`'s place once the call before it took its own. */
  const take = (seq: number) =>
    seq > 0 ? Deferred.await(place(seq - 1)) : Effect.void;
  return {
    /** Take `seq`'s place for a call that runs no tool, which no later call
     *  waits for. */
    pass: (seq: number) =>
      Effect.andThen(take(seq), Deferred.succeed(place(seq), undefined)),
    /**
     * Run `body` in `seq`'s place and `lane`. `follows` is how many calls, in
     * issue order, have finished when the body starts.
     */
    run: Effect.fn('callLanes.run')(function* <E, R>(
      seq: number,
      lane: Lane,
      body: (follows: number) => Effect.Effect<void, E, R>,
    ): Effect.fn.Return<void, E, R> {
      yield* take(seq);
      const after = lane === 'barrier' ? [barrier, ...since] : [barrier];
      const follows = lane === 'barrier' ? seq : throughBarrier;
      const done = Deferred.makeUnsafe<void>();
      if (lane === 'barrier')
        [barrier, throughBarrier, since] = [done, seq + 1, []];
      else since.push(done);
      yield* Deferred.succeed(place(seq), undefined);
      for (const call of after)
        if (call !== undefined) yield* Deferred.await(call);
      const ran = body(follows);
      yield* (lane === 'parallel' ? window.withPermits(1)(ran) : ran).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit)
            ? Deferred.succeed(done, undefined)
            : Effect.void,
        ),
      );
    }),
  };
});
